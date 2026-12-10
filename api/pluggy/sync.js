import {
  HttpError,
  buildLocalAccountDraft,
  getPluggyAccounts,
  getPluggyCreditCardBills,
  getPluggyItem,
  getPluggyTransactions,
  handleApiError,
  isValidItemId,
  mapPluggyTransaction,
  readJsonBody,
  requireSupabaseUser,
  sendJson,
  triggerPluggyItemRefresh
} from '../_lib/pluggy.js'

const INSERT_BATCH_SIZE = 100

function isoDaysAgo(days) {
  const dt = new Date()
  dt.setUTCDate(dt.getUTCDate() - days)
  return dt.toISOString().slice(0, 10)
}

async function resolveOrCreateLocalAccount({
  supabase,
  userId,
  existingAccounts,
  pluggyAccount,
  connectorName,
  mappedAccountId,
  nowIso
}) {
  const externalId = String(pluggyAccount.id)
  const draft = buildLocalAccountDraft({ pluggyAccount, connectorName, userId, nowIso })

  let matched = null
  if (mappedAccountId) {
    matched = existingAccounts.find((a) => a.id === mappedAccountId) || null
  }
  if (!matched) {
    matched = existingAccounts.find(
      (a) => a.external_source === 'pluggy' && a.external_id === externalId
    ) || null
  }

  if (matched) {
    const updates = {
      external_source: 'pluggy',
      external_id: externalId,
      last_synced_at: nowIso
    }
    if (draft.kind === 'card' && draft.credit_limit && !Number(matched.credit_limit)) {
      updates.credit_limit = draft.credit_limit
    }
    if (draft.kind === 'card' && draft.closing_day && !matched.closing_day) {
      updates.closing_day = draft.closing_day
    }
    if (draft.kind === 'card' && draft.due_day && !matched.due_day) {
      updates.due_day = draft.due_day
    }

    const { data, error } = await supabase
      .from('accounts')
      .update(updates)
      .eq('id', matched.id)
      .select()
      .single()

    if (error) throw error
    return { account: data, created: false }
  }

  const { data, error } = await supabase
    .from('accounts')
    .insert(draft)
    .select()
    .single()

  if (error) throw error
  existingAccounts.push(data)
  return { account: data, created: true }
}

async function fetchExistingExternalIds(supabase) {
  const ids = new Set()
  const PAGE_SIZE = 1000
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('transactions')
      .select('external_id')
      .eq('external_source', 'pluggy')
      .range(from, from + PAGE_SIZE - 1)

    if (error) throw error
    if (!data || data.length === 0) break
    for (const row of data) {
      if (row.external_id) ids.add(row.external_id)
    }
    if (data.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }

  return ids
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Método não permitido.' })
  }

  try {
    const { user, supabase } = await requireSupabaseUser(req)
    const body = await readJsonBody(req)

    const itemId = String(body.itemId || '').trim()
    if (!isValidItemId(itemId)) {
      throw new HttpError(400, 'Informe um itemId válido da Pluggy.', 'INVALID_ITEM_ID')
    }

    const rawDays = Number(body.days)
    const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(1, Math.round(rawDays))) : 90
    const accountMapping = body.accountMapping && typeof body.accountMapping === 'object'
      ? body.accountMapping
      : {}
    const triggerRefresh = Boolean(body.triggerRefresh)
    const onlyAccountIds = Array.isArray(body.accountIds) && body.accountIds.length > 0
      ? new Set(body.accountIds.map(String))
      : null

    let refreshInfo = null
    if (triggerRefresh) {
      refreshInfo = await triggerPluggyItemRefresh(itemId)
    }

    const item = await getPluggyItem(itemId)
    const connectorName = String(item?.connector?.name || body.connectorName || 'Open Finance').trim()
    const connectorId = Number(item?.connector?.id) || null
    const itemStatus = String(item?.status || 'UPDATED').toUpperCase()
    const nowIso = new Date().toISOString()

    // Registra ou atualiza a conexão antes de sincronizar contas e lançamentos
    const { error: upsertConnErr } = await supabase
      .from('pluggy_connections')
      .upsert(
        {
          user_id: user.id,
          item_id: itemId,
          connector_name: connectorName,
          connector_id: connectorId,
          status: itemStatus,
          updated_at: nowIso
        },
        { onConflict: 'user_id,item_id' }
      )

    if (upsertConnErr) throw upsertConnErr

    const pluggyAccounts = await getPluggyAccounts(itemId)
    const supportedAccounts = pluggyAccounts.filter((acc) => {
      const t = String(acc?.type || '').toUpperCase()
      return t === 'BANK' || t === 'CREDIT'
    })

    const { data: localAccountsData, error: localAccErr } = await supabase
      .from('accounts')
      .select('*')
      .order('created_at')

    if (localAccErr) throw localAccErr
    const existingAccounts = [...(localAccountsData || [])]

    const dateFrom = isoDaysAgo(days)
    const dateTo = nowIso.slice(0, 10)

    let totalFetched = 0
    let importedCount = 0
    let skippedCount = 0
    let createdAccountsCount = 0
    const accountDetails = []

    const existingExternalIds = await fetchExistingExternalIds(supabase)
    const seenInSync = new Set()

    for (const pluggyAccount of supportedAccounts) {
      const extAccountId = String(pluggyAccount.id)
      if (onlyAccountIds && !onlyAccountIds.has(extAccountId)) continue

      const { account: localAccount, created } = await resolveOrCreateLocalAccount({
        supabase,
        userId: user.id,
        existingAccounts,
        pluggyAccount,
        connectorName,
        mappedAccountId: accountMapping[extAccountId],
        nowIso
      })
      if (created) createdAccountsCount += 1

      const isCredit = String(pluggyAccount.type || '').toUpperCase() === 'CREDIT'
      const [rawTransactions, billMonthMap] = await Promise.all([
        getPluggyTransactions(extAccountId, { dateFrom, dateTo }),
        isCredit ? getPluggyCreditCardBills(extAccountId) : Promise.resolve(new Map())
      ])

      const rowsToInsert = []
      let accountSkipped = 0

      for (const tx of rawTransactions) {
        const extTxId = tx?.id ? String(tx.id) : ''
        if (!extTxId) continue

        if (existingExternalIds.has(extTxId) || seenInSync.has(extTxId)) {
          accountSkipped += 1
          continue
        }

        const mapped = mapPluggyTransaction({
          tx,
          localAccount,
          pluggyAccount,
          userId: user.id,
          billMonthMap
        })
        if (!mapped) continue

        seenInSync.add(extTxId)
        rowsToInsert.push(mapped)
      }

      let accountImported = rowsToInsert.length
      for (let i = 0; i < rowsToInsert.length; i += INSERT_BATCH_SIZE) {
        const chunk = rowsToInsert.slice(i, i + INSERT_BATCH_SIZE)
        const { error: insertErr } = await supabase.from('transactions').insert(chunk)
        if (insertErr) {
          // Caso ocorra corrida simultânea com o índice único parcial, insere linha a linha ignorando 23505
          if (insertErr.code === '23505') {
            for (const row of chunk) {
              const { error: singleErr } = await supabase.from('transactions').insert(row)
              if (singleErr?.code === '23505') {
                accountSkipped += 1
                accountImported -= 1
              } else if (singleErr) {
                throw singleErr
              }
            }
          } else {
            throw insertErr
          }
        }
      }

      totalFetched += rawTransactions.length
      importedCount += accountImported
      skippedCount += accountSkipped

      accountDetails.push({
        pluggyAccountId: extAccountId,
        localAccountId: localAccount.id,
        name: localAccount.name,
        type: isCredit ? 'credit' : 'bank',
        balance: Number(pluggyAccount.balance) || 0,
        created,
        fetched: rawTransactions.length,
        imported: accountImported,
        skipped: accountSkipped
      })
    }

    const summary = {
      importedCount,
      skippedCount,
      totalFetched,
      createdAccountsCount,
      accountsCount: accountDetails.length,
      dateFrom,
      dateTo,
      itemStatus,
      executionStatus: item?.executionStatus || null,
      refreshRequested: triggerRefresh,
      refreshSkippedReason: refreshInfo?.skipped ? refreshInfo.reason : null
    }

    const { data: savedConnection, error: updateConnErr } = await supabase
      .from('pluggy_connections')
      .update({
        connector_name: connectorName,
        connector_id: connectorId,
        status: itemStatus,
        last_synced_at: nowIso,
        last_sync_summary: summary,
        updated_at: nowIso
      })
      .eq('item_id', itemId)
      .select()
      .single()

    if (updateConnErr) throw updateConnErr

    return sendJson(res, 200, {
      connection: savedConnection,
      summary,
      accounts: accountDetails
    })
  } catch (err) {
    return handleApiError(res, err)
  }
}

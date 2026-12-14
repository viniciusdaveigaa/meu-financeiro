import {
  HttpError,
  addDaysIso,
  assertItemOwnership,
  buildLocalAccountDraft,
  buildPluggySavingsBoxDrafts,
  classifyPluggyAccount,
  daysAgoBrazilIso,
  getPluggyAccounts,
  getPluggyCreditCardBills,
  getPluggyInvestments,
  getPluggyItem,
  getPluggyTransactions,
  handleApiError,
  inferClosingDayFromBillsAndTransactions,
  isBalanceColumnMissingError,
  isMeuPluggyConnector,
  isParentColumnMissingError,
  isPluggyAccountSupported,
  isProbableManualDuplicate,
  isSavingsExternalColumnMissingError,
  isSavingsTableMissingError,
  isValidItemId,
  mapPluggyTransaction,
  readJsonBody,
  requireSupabaseUser,
  sendJson,
  todayBrazilIso,
  triggerPluggyItemRefresh
} from '../_lib/pluggy.js'

const INSERT_BATCH_SIZE = 100
const UPDATE_CONCURRENCY = 20

function stripOptionalColumns(obj, { stripBalance = false, stripParent = false } = {}) {
  const next = { ...obj }
  if (stripBalance) {
    delete next.external_balance
    delete next.external_available_limit
  }
  if (stripParent) {
    delete next.parent_account_id
  }
  return next
}

async function resolveOrCreateLocalAccount({
  supabase,
  userId,
  existingAccounts,
  pluggyAccount,
  siblingAccounts,
  connectorName,
  mappedAccountId,
  parentAccountId,
  nowIso
}) {
  const externalId = String(pluggyAccount.id)
  const classification = classifyPluggyAccount(pluggyAccount)
  const draft = buildLocalAccountDraft({
    pluggyAccount,
    connectorName,
    userId,
    nowIso,
    siblingAccounts
  })
  if (draft.kind === 'card' && parentAccountId) {
    draft.parent_account_id = parentAccountId
  }

  let matched = null
  if (mappedAccountId) {
    matched = existingAccounts.find((a) => a.id === mappedAccountId) || null
  }
  const previousLinked = existingAccounts.find(
    (a) => a.external_source === 'pluggy' && a.external_id === externalId
  ) || null

  if (!matched) {
    matched = previousLinked
  }

  // Se o usuário remapeou esta conta Pluggy para outra conta local, libera o vínculo externo da anterior
  if (matched && previousLinked && previousLinked.id !== matched.id) {
    await supabase
      .from('accounts')
      .update({ external_source: null, external_id: null })
      .eq('id', previousLinked.id)
    previousLinked.external_source = null
    previousLinked.external_id = null
  }

  let balanceMigrationRecommended = false

  if (matched) {
    const updates = {
      external_source: 'pluggy',
      external_id: externalId,
      external_balance: draft.external_balance,
      external_available_limit: draft.external_available_limit,
      last_synced_at: nowIso
    }
    if (draft.kind === 'card' && draft.credit_limit) {
      updates.credit_limit = draft.credit_limit
    }
    if (draft.kind === 'card' && draft.closing_day && !matched.closing_day) {
      updates.closing_day = draft.closing_day
    }
    if (draft.kind === 'card' && draft.due_day && !matched.due_day) {
      updates.due_day = draft.due_day
    }
    if (draft.kind === 'card' && parentAccountId && !matched.parent_account_id && matched.id !== parentAccountId) {
      updates.parent_account_id = parentAccountId
    }
    // Se esta conta é poupança e tem nome exatamente igual a uma conta corrente já sincronizada, diferencia automaticamente
    if (
      classification.isSavings &&
      draft.name !== matched.name &&
      existingAccounts.some(
        (other) =>
          other.id !== matched.id &&
          other.external_source === 'pluggy' &&
          other.name === matched.name
      )
    ) {
      updates.name = draft.name
    }

    let stripBalance = false
    let stripParent = false
    let res = await supabase
      .from('accounts')
      .update(updates)
      .eq('id', matched.id)
      .select()
      .single()

    for (let attempt = 0; attempt < 2 && res.error; attempt += 1) {
      if (isBalanceColumnMissingError(res.error)) {
        balanceMigrationRecommended = true
        stripBalance = true
      } else if (isParentColumnMissingError(res.error)) {
        stripParent = true
      } else {
        break
      }
      res = await supabase
        .from('accounts')
        .update(stripOptionalColumns(updates, { stripBalance, stripParent }))
        .eq('id', matched.id)
        .select()
        .single()
    }

    if (res.error) throw res.error
    const idx = existingAccounts.findIndex((a) => a.id === matched.id)
    if (idx !== -1) existingAccounts[idx] = res.data
    return { account: res.data, created: false, balanceMigrationRecommended }
  }

  let stripBalance = false
  let stripParent = false
  let res = await supabase
    .from('accounts')
    .insert(draft)
    .select()
    .single()

  for (let attempt = 0; attempt < 2 && res.error; attempt += 1) {
    if (isBalanceColumnMissingError(res.error)) {
      balanceMigrationRecommended = true
      stripBalance = true
    } else if (isParentColumnMissingError(res.error)) {
      stripParent = true
    } else {
      break
    }
    res = await supabase
      .from('accounts')
      .insert(stripOptionalColumns(draft, { stripBalance, stripParent }))
      .select()
      .single()
  }

  if (res.error) throw res.error
  existingAccounts.push(res.data)
  return { account: res.data, created: true, balanceMigrationRecommended }
}

function normalizeBoxKey(name = '') {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

async function syncPluggySavingsBoxes({
  supabase,
  userId,
  drafts = [],
  todayDate,
  nowIso
}) {
  if (!Array.isArray(drafts) || drafts.length === 0) {
    return { syncedCount: 0, createdCount: 0, boxes: [] }
  }

  const [boxesRes, contribsRes] = await Promise.all([
    supabase.from('savings_boxes').select('*').order('created_at'),
    supabase.from('savings_contributions').select('id, box_id, amount, type')
  ])

  if (boxesRes.error || contribsRes.error) {
    if (isSavingsTableMissingError(boxesRes.error) || isSavingsTableMissingError(contribsRes.error)) {
      return { syncedCount: 0, createdCount: 0, boxes: [] }
    }
    // Nunca interrompe a sincronização bancária principal por erro secundário nas caixinhas
    return { syncedCount: 0, createdCount: 0, boxes: [] }
  }

  const existingBoxes = [...(boxesRes.data || [])]
  const balanceByBoxId = new Map()
  for (const row of contribsRes.data || []) {
    const signed = row.type === 'withdrawal' ? -Number(row.amount || 0) : Number(row.amount || 0)
    balanceByBoxId.set(row.box_id, Number(((balanceByBoxId.get(row.box_id) || 0) + signed).toFixed(2)))
  }

  let createdCount = 0
  let syncedCount = 0
  const syncedBoxes = []

  for (const draft of drafts) {
    let matched =
      existingBoxes.find(
        (b) => b.external_source === 'pluggy' && b.external_id === draft.externalId
      ) ||
      existingBoxes.find((b) => normalizeBoxKey(b.name) === normalizeBoxKey(draft.name)) ||
      null

    let created = false

    if (!matched) {
      let insertRes = await supabase
        .from('savings_boxes')
        .insert({
          user_id: userId,
          name: draft.name,
          external_source: 'pluggy',
          external_id: draft.externalId,
          last_synced_at: nowIso
        })
        .select()
        .single()

      if (isSavingsExternalColumnMissingError(insertRes.error)) {
        insertRes = await supabase
          .from('savings_boxes')
          .insert({
            user_id: userId,
            name: draft.name
          })
          .select()
          .single()
      }

      if (insertRes.error || !insertRes.data) continue
      matched = insertRes.data
      existingBoxes.push(matched)
      created = true
      createdCount += 1
    } else {
      const updatePatch = {
        external_source: 'pluggy',
        external_id: draft.externalId,
        last_synced_at: nowIso
      }
      const updateRes = await supabase
        .from('savings_boxes')
        .update(updatePatch)
        .eq('id', matched.id)
      if (updateRes.error && !isSavingsExternalColumnMissingError(updateRes.error)) {
        // Ignora erro não-crítico na atualização de metadados
      }
    }

    const currentBalance = Number((balanceByBoxId.get(matched.id) || 0).toFixed(2))
    const targetBalance = Number(draft.balance.toFixed(2))
    const delta = Number((targetBalance - currentBalance).toFixed(2))

    if (Math.abs(delta) >= 0.01) {
      const contribRow = {
        box_id: matched.id,
        user_id: userId,
        amount: Math.abs(delta),
        date: todayDate,
        type: delta > 0 ? 'deposit' : 'withdrawal'
      }
      let contribRes = await supabase.from('savings_contributions').insert(contribRow)
      if (contribRes.error && delta > 0 && String(contribRes.error.message || '').toLowerCase().includes('type')) {
        const { type: _removed, ...withoutType } = contribRow
        contribRes = await supabase.from('savings_contributions').insert(withoutType)
      }
      if (!contribRes.error) {
        balanceByBoxId.set(matched.id, targetBalance)
      }
    }

    syncedCount += 1
    syncedBoxes.push({
      id: matched.id,
      name: matched.name,
      balance: targetBalance,
      lotsCount: draft.lotsCount,
      created
    })
  }

  return { syncedCount, createdCount, boxes: syncedBoxes }
}

async function fetchExistingExternalMap(supabase) {
  const map = new Map()
  const PAGE_SIZE = 1000
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, external_id')
      .eq('external_source', 'pluggy')
      .range(from, from + PAGE_SIZE - 1)

    if (error) throw error
    if (!data || data.length === 0) break
    for (const row of data) {
      if (row.external_id && row.id) map.set(row.external_id, row.id)
    }
    if (data.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }

  return map
}

async function fetchExistingManualTransactions(supabase, { dateFrom, dateTo }) {
  const rows = []
  const PAGE_SIZE = 1000
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, account_id, date, type, amount, description')
      .is('external_id', null)
      .gte('date', dateFrom)
      .lte('date', dateTo)
      .range(from, from + PAGE_SIZE - 1)

    if (error) throw error
    if (!data || data.length === 0) break
    rows.push(...data)
    if (data.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }

  return rows
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Método não permitido.' })
  }

  try {
    const { user, supabase, credentials } = await requireSupabaseUser(req)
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
    const skipProbableDuplicates = Boolean(body.skipProbableDuplicates)
    const reclassifyExisting = Boolean(body.reclassifyExisting)
    const onlyAccountIds = Array.isArray(body.accountIds) && body.accountIds.length > 0
      ? new Set(body.accountIds.map(String))
      : null

    let item = await getPluggyItem(itemId, credentials)
    assertItemOwnership(item, user.id)
    const connectorName = String(item?.connector?.name || body.connectorName || 'Open Finance').trim()
    const connectorId = Number(item?.connector?.id) || null
    const isProxyMeuPluggy = isMeuPluggyConnector(connectorName)

    let refreshInfo = null
    if (triggerRefresh) {
      if (isProxyMeuPluggy) {
        // Proxy items do Meu Pluggy são atualizados automaticamente a cada 24h pelo portal meu.pluggy.ai
        refreshInfo = {
          skipped: true,
          reason: 'Conexões via Meu Pluggy são atualizadas automaticamente a cada 24h.'
        }
      } else {
        refreshInfo = await triggerPluggyItemRefresh(itemId, credentials)
        if (!refreshInfo?.skipped && refreshInfo?.id) {
          item = refreshInfo
        }
      }
    }

    const itemStatus = String(item?.status || 'UPDATED').toUpperCase()
    const nowIso = new Date().toISOString()
    const dateFrom = daysAgoBrazilIso(days)
    const dateTo = todayBrazilIso()
    // Margem de +1 dia na query à Pluggy para não perder compras feitas no Brasil após 21h BRT (dia seguinte em UTC)
    const pluggyQueryDateTo = addDaysIso(dateTo, 1) || dateTo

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

    if (upsertConnErr) {
      if (upsertConnErr.code === '23505') {
        throw new HttpError(
          403,
          'Esta conexão da Pluggy já está vinculada a outro usuário.',
          'ITEM_ALREADY_CLAIMED'
        )
      }
      throw upsertConnErr
    }

    const [pluggyAccounts, investments, localAccountsRes, existingExternalMap, manualPool] =
      await Promise.all([
        getPluggyAccounts(itemId, credentials),
        getPluggyInvestments(itemId, credentials),
        supabase.from('accounts').select('*').order('created_at'),
        fetchExistingExternalMap(supabase),
        skipProbableDuplicates
          ? fetchExistingManualTransactions(supabase, { dateFrom, dateTo })
          : Promise.resolve([])
      ])

    if (localAccountsRes.error) throw localAccountsRes.error
    const existingAccounts = [...(localAccountsRes.data || [])]

    const supportedAccounts = pluggyAccounts
      .filter((acc) => {
        return isPluggyAccountSupported(acc) && (!onlyAccountIds || onlyAccountIds.has(String(acc.id)))
      })
      .sort((a, b) => {
        // Resolve contas bancárias (principalmente conta corrente) ANTES dos cartões
        // para poder vincular automaticamente `parent_account_id` dos cartões ao banco correspondente
        const ca = classifyPluggyAccount(a)
        const cb = classifyPluggyAccount(b)
        const wa = ca.kind === 'account' ? (ca.isSavings ? 1 : 0) : 2
        const wb = cb.kind === 'account' ? (cb.isSavings ? 1 : 0) : 2
        return wa - wb
      })

    // Resolve contas locais sequencialmente para evitar colisão de remapeamento
    const resolvedPairs = []
    let createdAccountsCount = 0
    let balanceMigrationRecommended = false
    let primaryCheckingLocalId = null

    for (const pluggyAccount of supportedAccounts) {
      const extAccountId = String(pluggyAccount.id)
      const classification = classifyPluggyAccount(pluggyAccount)
      const resolved = await resolveOrCreateLocalAccount({
        supabase,
        userId: user.id,
        existingAccounts,
        pluggyAccount,
        siblingAccounts: supportedAccounts,
        connectorName,
        mappedAccountId: accountMapping[extAccountId],
        parentAccountId: classification.kind === 'card' ? primaryCheckingLocalId : null,
        nowIso
      })
      if (classification.kind === 'account' && !classification.isSavings && !primaryCheckingLocalId) {
        primaryCheckingLocalId = resolved.account.id
      } else if (classification.kind === 'account' && !primaryCheckingLocalId) {
        primaryCheckingLocalId = resolved.account.id
      }
      if (resolved.created) createdAccountsCount += 1
      if (resolved.balanceMigrationRecommended) balanceMigrationRecommended = true
      resolvedPairs.push({
        pluggyAccount,
        classification,
        localAccount: resolved.account,
        created: resolved.created
      })
    }

    // Busca transações e faturas de todas as contas em paralelo para acelerar o sync
    const fetchedPerAccount = await Promise.all(
      resolvedPairs.map(async (pair) => {
        const extAccountId = String(pair.pluggyAccount.id)
        const isCredit = pair.classification.isCredit
        const [rawTransactions, billInfo] = await Promise.all([
          getPluggyTransactions(extAccountId, { dateFrom, dateTo: pluggyQueryDateTo, credentials }),
          isCredit
            ? getPluggyCreditCardBills(extAccountId, credentials)
            : Promise.resolve({
                billMonthMap: new Map(),
                bills: [],
                inferredClosingDay: null,
                inferredDueDay: null
              })
        ])

        const closingFromTx = isCredit && !billInfo.inferredClosingDay && !pair.localAccount.closing_day
          ? inferClosingDayFromBillsAndTransactions(billInfo.bills, rawTransactions)
          : null
        const resolvedClosingDay = billInfo.inferredClosingDay || closingFromTx || null
        const resolvedDueDay = billInfo.inferredDueDay || null

        // Persiste dia de fechamento/vencimento inferido das faturas quando estiver ausente na conta local
        let updatedLocalAccount = pair.localAccount
        if (isCredit) {
          const datePatch = {}
          if (!pair.localAccount.closing_day && resolvedClosingDay) {
            datePatch.closing_day = resolvedClosingDay
          }
          if (!pair.localAccount.due_day && resolvedDueDay) {
            datePatch.due_day = resolvedDueDay
          }
          if (Object.keys(datePatch).length > 0) {
            const { data: patchedAcc } = await supabase
              .from('accounts')
              .update(datePatch)
              .eq('id', pair.localAccount.id)
              .select()
              .single()
            if (patchedAcc) {
              updatedLocalAccount = patchedAcc
            }
          }
        }

        return {
          ...pair,
          localAccount: updatedLocalAccount,
          extAccountId,
          isCredit,
          rawTransactions,
          billMonthMap: billInfo.billMonthMap,
          inferredClosingDay: resolvedClosingDay,
          inferredDueDay: resolvedDueDay
        }
      })
    )

    const seenInSync = new Set()
    const consumedManualIds = new Set()
    let totalFetched = 0
    let importedCount = 0
    let reclassifiedCount = 0
    let skippedCount = 0
    let probableDuplicateCount = 0
    const accountDetails = []

    for (const entry of fetchedPerAccount) {
      const {
        pluggyAccount,
        classification,
        localAccount,
        created,
        extAccountId,
        isCredit,
        rawTransactions,
        billMonthMap,
        inferredClosingDay,
        inferredDueDay
      } = entry
      const rowsToInsert = []
      const rowsToReclassify = []
      let accountSkipped = 0

      for (const tx of rawTransactions) {
        const extTxId = tx?.id ? String(tx.id) : ''
        if (!extTxId) continue

        if (seenInSync.has(extTxId)) {
          accountSkipped += 1
          continue
        }

        const existingRowId = existingExternalMap.get(extTxId)
        if (existingRowId) {
          if (reclassifyExisting) {
            const mapped = mapPluggyTransaction({
              tx,
              localAccount,
              pluggyAccount,
              userId: user.id,
              billMonthMap,
              inferredClosingDay,
              inferredDueDay
            })
            if (mapped) {
              seenInSync.add(extTxId)
              rowsToReclassify.push({
                id: existingRowId,
                patch: {
                  date: mapped.date,
                  description: mapped.description,
                  category: mapped.category,
                  payment_method: mapped.payment_method,
                  affects_balance: mapped.affects_balance,
                  is_invoice_payment: mapped.is_invoice_payment,
                  invoice_month: mapped.invoice_month,
                  is_paid: mapped.is_paid,
                  installment_number: mapped.installment_number,
                  installment_total: mapped.installment_total
                }
              })
              continue
            }
          }
          accountSkipped += 1
          continue
        }

        const mapped = mapPluggyTransaction({
          tx,
          localAccount,
          pluggyAccount,
          userId: user.id,
          billMonthMap,
          inferredClosingDay,
          inferredDueDay
        })
        if (!mapped) continue

        if (skipProbableDuplicates && manualPool.length > 0) {
          const dupMatch = manualPool.find(
            (m) =>
              !consumedManualIds.has(m.id) &&
              (!m.account_id || m.account_id === localAccount.id) &&
              isProbableManualDuplicate(mapped, m)
          )
          if (dupMatch) {
            // Consome 1-para-1 para não descartar duas compras reais idênticas no mesmo dia
            consumedManualIds.add(dupMatch.id)
            accountSkipped += 1
            probableDuplicateCount += 1
            continue
          }
        }

        seenInSync.add(extTxId)
        rowsToInsert.push(mapped)
      }

      for (let i = 0; i < rowsToReclassify.length; i += UPDATE_CONCURRENCY) {
        const batch = rowsToReclassify.slice(i, i + UPDATE_CONCURRENCY)
        const results = await Promise.all(
          batch.map(({ id, patch }) => supabase.from('transactions').update(patch).eq('id', id))
        )
        const failed = results.find((r) => r.error)
        if (failed?.error) throw failed.error
      }

      let accountImported = rowsToInsert.length
      for (let i = 0; i < rowsToInsert.length; i += INSERT_BATCH_SIZE) {
        const chunk = rowsToInsert.slice(i, i + INSERT_BATCH_SIZE)
        const { error: insertErr } = await supabase.from('transactions').insert(chunk)
        if (insertErr) {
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
      reclassifiedCount += rowsToReclassify.length
      skippedCount += accountSkipped

      accountDetails.push({
        pluggyAccountId: extAccountId,
        localAccountId: localAccount.id,
        name: localAccount.name,
        type: classification.remoteType,
        subtypeLabel: classification.subtypeLabel,
        balance: Number(pluggyAccount.balance) || 0,
        creditLimit: Number(pluggyAccount.creditData?.creditLimit) || null,
        availableCreditLimit:
          pluggyAccount.creditData?.availableCreditLimit != null
            ? Number(pluggyAccount.creditData.availableCreditLimit)
            : null,
        created,
        fetched: rawTransactions.length,
        imported: accountImported,
        reclassified: rowsToReclassify.length,
        skipped: accountSkipped
      })
    }

    const savingsDrafts = buildPluggySavingsBoxDrafts({
      investments,
      pluggyAccounts,
      connectorName,
      itemId
    })
    const savingsSyncResult = await syncPluggySavingsBoxes({
      supabase,
      userId: user.id,
      drafts: savingsDrafts,
      todayDate: dateTo,
      nowIso
    })

    const investmentsTotal = Number(
      savingsDrafts.reduce((sum, box) => sum + (Number(box.balance) || 0), 0).toFixed(2)
    )

    const summary = {
      importedCount,
      reclassifiedCount,
      skippedCount,
      probableDuplicateCount,
      totalFetched,
      createdAccountsCount,
      accountsCount: accountDetails.length,
      investmentsCount: savingsDrafts.length,
      investmentsTotal,
      investments: investments.slice(0, 20),
      savingsBoxesSyncedCount: savingsSyncResult.syncedCount,
      savingsBoxesCreatedCount: savingsSyncResult.createdCount,
      syncedSavingsBoxes: savingsSyncResult.boxes,
      dateFrom,
      dateTo,
      itemStatus,
      isProxyMeuPluggy,
      executionStatus: item?.executionStatus || null,
      refreshRequested: triggerRefresh,
      refreshSkippedReason: refreshInfo?.skipped ? refreshInfo.reason : null,
      balanceMigrationRecommended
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
      accounts: accountDetails,
      investments
    })
  } catch (err) {
    return handleApiError(res, err)
  }
}

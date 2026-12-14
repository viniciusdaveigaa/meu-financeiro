import {
  HttpError,
  assertItemOwnership,
  classifyPluggyAccount,
  getPluggyAccounts,
  getPluggyItem,
  getQuery,
  handleApiError,
  isPluggyAccountSupported,
  isValidItemId,
  requireSupabaseUser,
  sendJson
} from '../_lib/pluggy.js'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Método não permitido.' })
  }

  try {
    const { user, supabase, credentials } = await requireSupabaseUser(req)
    const query = getQuery(req)
    const itemId = String(query.itemId || '').trim()

    if (!isValidItemId(itemId)) {
      throw new HttpError(400, 'Informe um itemId válido da Pluggy.', 'INVALID_ITEM_ID')
    }

    const [{ data: existingConn, error: connErr }, { data: localAccounts, error: accErr }] =
      await Promise.all([
        supabase.from('pluggy_connections').select('item_id, connector_name').eq('item_id', itemId).maybeSingle(),
        supabase.from('accounts').select('id, name, kind, card_type, external_source, external_id').order('created_at')
      ])

    if (connErr) throw connErr
    if (accErr) throw accErr
    if (!existingConn) {
      throw new HttpError(404, 'Conexão Open Finance não encontrada para este usuário.', 'CONNECTION_NOT_FOUND')
    }

    const [item, pluggyAccounts] = await Promise.all([
      getPluggyItem(itemId, credentials),
      getPluggyAccounts(itemId, credentials)
    ])
    assertItemOwnership(item, user.id)

    const supported = pluggyAccounts
      .filter((acc) => isPluggyAccountSupported(acc))
      .map((acc) => {
        const extId = String(acc.id)
        const classification = classifyPluggyAccount(acc)
        const linked = (localAccounts || []).find(
          (l) => l.external_source === 'pluggy' && l.external_id === extId
        )
        const rawNumber = String(acc.number || acc.bankData?.transferNumber || '').replace(/[^a-zA-Z0-9]/g, '')
        return {
          id: extId,
          name: String(acc.marketingName || acc.name || 'Conta Open Finance').trim(),
          type: classification.remoteType,
          subtype: acc.subtype || null,
          subtypeLabel: classification.subtypeLabel,
          last4: rawNumber.length >= 2 ? rawNumber.slice(-4) : null,
          balance: Number(acc.balance) || 0,
          creditLimit: Number(acc.creditData?.creditLimit) || null,
          availableCreditLimit:
            acc.creditData?.availableCreditLimit != null
              ? Number(acc.creditData.availableCreditLimit)
              : null,
          linkedLocalAccountId: linked?.id || ''
        }
      })

    return sendJson(res, 200, {
      itemId,
      connectorName: item?.connector?.name || existingConn.connector_name || 'Open Finance',
      status: item?.status || 'UPDATED',
      accounts: supported
    })
  } catch (err) {
    return handleApiError(res, err)
  }
}

import {
  HttpError,
  createConnectToken,
  getQuery,
  handleApiError,
  isValidItemId,
  readJsonBody,
  requireSupabaseUser,
  sendJson
} from './_lib/pluggy.js'

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Método não permitido.' })
  }

  try {
    const { user, supabase, credentials } = await requireSupabaseUser(req)
    const query = getQuery(req)
    const body = req.method === 'POST' ? await readJsonBody(req) : {}
    const requestedItemId = String(body.itemId || query.itemId || '').trim()

    let itemId
    if (requestedItemId) {
      if (!isValidItemId(requestedItemId)) {
        throw new HttpError(400, 'itemId inválido.', 'INVALID_ITEM_ID')
      }
      // Garante que o usuário só possa gerar token de atualização para conexões próprias
      const { data: existing, error } = await supabase
        .from('pluggy_connections')
        .select('item_id')
        .eq('item_id', requestedItemId)
        .maybeSingle()

      if (error) throw error
      if (!existing) {
        throw new HttpError(404, 'Conexão Open Finance não encontrada para este usuário.', 'CONNECTION_NOT_FOUND')
      }
      itemId = existing.item_id
    }

    const accessToken = await createConnectToken({
      itemId,
      clientUserId: user.id,
      credentials
    })

    return sendJson(res, 200, { accessToken })
  } catch (err) {
    return handleApiError(res, err)
  }
}

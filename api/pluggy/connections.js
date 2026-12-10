import {
  HttpError,
  getQuery,
  handleApiError,
  isPluggyConfigured,
  isSchemaMissingError,
  isValidItemId,
  readJsonBody,
  requireSupabaseUser,
  sendJson
} from '../_lib/pluggy.js'

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'DELETE') {
    return sendJson(res, 405, { error: 'Método não permitido.' })
  }

  try {
    const { user, supabase, credentials } = await requireSupabaseUser(req)
    const configured = Boolean(credentials) || isPluggyConfigured(user)

    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('pluggy_connections')
        .select('*')
        .order('updated_at', { ascending: false })

      if (error) {
        if (isSchemaMissingError(error)) {
          return sendJson(res, 200, {
            configured,
            migrationRequired: true,
            connections: []
          })
        }
        throw error
      }

      return sendJson(res, 200, {
        configured,
        migrationRequired: false,
        connections: data || []
      })
    }

    const query = getQuery(req)
    const body = await readJsonBody(req)
    const itemId = String(body.itemId || query.itemId || '').trim()

    if (!isValidItemId(itemId)) {
      throw new HttpError(400, 'Informe um itemId válido para desconectar.', 'INVALID_ITEM_ID')
    }

    const { error } = await supabase
      .from('pluggy_connections')
      .delete()
      .eq('item_id', itemId)

    if (error) throw error

    return sendJson(res, 200, { ok: true, itemId })
  } catch (err) {
    return handleApiError(res, err)
  }
}

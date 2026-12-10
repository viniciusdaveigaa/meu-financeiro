import { createClient } from '@supabase/supabase-js'
import { cleanTransactionDescription, guessCategory } from '../../src/utils/bankParsers.js'

const PLUGGY_BASE_URL = 'https://api.pluggy.ai'
const API_KEY_TTL_MS = 90 * 60 * 1000 // API keys da Pluggy expiram em ~2h
const ITEM_ID_REGEX = /^[a-zA-Z0-9_-]{4,120}$/

let cachedApiKey = null
let cachedApiKeyExpiresAt = 0

export class HttpError extends Error {
  constructor(status, message, code = 'ERROR', details = null) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export function isPluggyConfigured() {
  return Boolean(process.env.PLUGGY_CLIENT_ID?.trim() && process.env.PLUGGY_CLIENT_SECRET?.trim())
}

export function isValidItemId(value) {
  return typeof value === 'string' && ITEM_ID_REGEX.test(value.trim())
}

export function isMeuPluggyConnector(name = '') {
  return String(name || '').replace(/\s+/g, '').toLowerCase().includes('meupluggy')
}

export function isSchemaMissingError(error) {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '').toLowerCase()
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('pluggy_connections') && msg.includes('does not exist')) ||
    msg.includes('could not find the table') ||
    (msg.includes('external_source') && (msg.includes('does not exist') || msg.includes('schema cache'))) ||
    (msg.includes('external_id') && (msg.includes('does not exist') || msg.includes('schema cache')))
  )
}

export function isBalanceColumnMissingError(error) {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '').toLowerCase()
  return (
    (code === '42703' || code === 'PGRST204') &&
    (msg.includes('external_balance') || msg.includes('external_available_limit'))
  )
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  if (typeof res.setHeader === 'function') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
  }
  res.statusCode = status
  res.end(body)
}

export function getQuery(req) {
  if (req.query && typeof req.query === 'object') {
    return req.query
  }
  const parsed = new URL(req.url || '/', 'http://localhost')
  return Object.fromEntries(parsed.searchParams.entries())
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body)
    } catch {
      throw new HttpError(400, 'Corpo JSON inválido.', 'INVALID_JSON')
    }
  }

  const chunks = []
  let totalBytes = 0
  const MAX_BYTES = 1024 * 256

  for await (const chunk of req) {
    totalBytes += chunk.length
    if (totalBytes > MAX_BYTES) {
      throw new HttpError(413, 'Payload muito grande.', 'PAYLOAD_TOO_LARGE')
    }
    chunks.push(chunk)
  }

  if (chunks.length === 0) return {}
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}

  try {
    return JSON.parse(raw)
  } catch {
    throw new HttpError(400, 'Corpo JSON inválido.', 'INVALID_JSON')
  }
}

export function handleApiError(res, err) {
  if (err instanceof HttpError) {
    return sendJson(res, err.status, {
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {})
    })
  }
  if (isSchemaMissingError(err)) {
    return sendJson(res, 409, {
      code: 'MIGRATION_REQUIRED',
      error: 'Execute a migration supabase/migrations/015_pluggy_open_finance.sql no SQL Editor do Supabase antes de sincronizar.'
    })
  }
  console.error('[Pluggy API Error]', err)
  return sendJson(res, 500, {
    code: 'INTERNAL_ERROR',
    error: err?.message || 'Erro interno ao processar a solicitação Open Finance.'
  })
}

export async function requireSupabaseUser(req) {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim()
  const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim()

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new HttpError(
      503,
      'Variáveis VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY não configuradas no ambiente do servidor.',
      'SUPABASE_NOT_CONFIGURED'
    )
  }

  const authHeader = String(req.headers?.authorization || req.headers?.Authorization || '')
  const match = authHeader.match(/^Bearer\s+(.+)$/i)
  const token = match?.[1]?.trim()

  if (!token) {
    throw new HttpError(401, 'Sessão não autenticada. Faça login novamente.', 'UNAUTHORIZED')
  }

  // Usa a chave pública anon com o JWT do usuário para manter 100% do RLS ativo (sem service_role).
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } }
  })

  const { data, error } = await supabase.auth.getUser(token)
  if (error || !data?.user?.id) {
    throw new HttpError(401, 'Token de sessão inválido ou expirado. Entre novamente.', 'UNAUTHORIZED')
  }

  return { user: data.user, supabase }
}

async function pluggyFetch(pathOrUrl, { method = 'GET', apiKey, body } = {}) {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${PLUGGY_BASE_URL}${pathOrUrl}`
  const headers = { Accept: 'application/json' }
  if (apiKey) headers['X-API-KEY'] = apiKey
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  })

  const text = await response.text()
  let json = null
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = { message: text }
    }
  }

  if (!response.ok) {
    const detailMsg = json?.message || json?.error || `HTTP ${response.status}`
    throw new HttpError(
      response.status === 401 || response.status === 403 ? 502 : response.status,
      `Erro na API Pluggy: ${detailMsg}`,
      'PLUGGY_UPSTREAM_ERROR',
      { upstreamStatus: response.status }
    )
  }

  return json
}

export async function getPluggyApiKey({ forceRefresh = false } = {}) {
  if (!isPluggyConfigured()) {
    throw new HttpError(
      503,
      'Defina PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET nas variáveis de ambiente do servidor (.env local ou Vercel).',
      'PLUGGY_NOT_CONFIGURED'
    )
  }

  if (!forceRefresh && cachedApiKey && Date.now() < cachedApiKeyExpiresAt) {
    return cachedApiKey
  }

  const data = await pluggyFetch('/auth', {
    method: 'POST',
    body: {
      clientId: process.env.PLUGGY_CLIENT_ID.trim(),
      clientSecret: process.env.PLUGGY_CLIENT_SECRET.trim()
    }
  })

  if (!data?.apiKey) {
    throw new HttpError(502, 'A Pluggy não retornou uma apiKey válida.', 'PLUGGY_AUTH_FAILED')
  }

  cachedApiKey = data.apiKey
  cachedApiKeyExpiresAt = Date.now() + API_KEY_TTL_MS
  return cachedApiKey
}

async function pluggyAuthedFetch(pathOrUrl, options = {}) {
  const apiKey = await getPluggyApiKey()
  try {
    return await pluggyFetch(pathOrUrl, { ...options, apiKey })
  } catch (err) {
    if (err instanceof HttpError && err.details?.upstreamStatus === 401) {
      const freshKey = await getPluggyApiKey({ forceRefresh: true })
      return pluggyFetch(pathOrUrl, { ...options, apiKey: freshKey })
    }
    throw err
  }
}

export async function createConnectToken({ itemId, clientUserId } = {}) {
  const payload = {}
  if (itemId) payload.itemId = itemId
  if (clientUserId) {
    payload.options = { clientUserId }
  }
  const data = await pluggyAuthedFetch('/connect_token', { method: 'POST', body: payload })
  if (!data?.accessToken) {
    throw new HttpError(502, 'A Pluggy não retornou um accessToken.', 'PLUGGY_TOKEN_FAILED')
  }
  return data.accessToken
}

export async function getPluggyItem(itemId) {
  return pluggyAuthedFetch(`/items/${encodeURIComponent(itemId)}`)
}

export async function triggerPluggyItemRefresh(itemId) {
  try {
    return await pluggyAuthedFetch(`/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: {}
    })
  } catch (err) {
    // Proxy items do Meu Pluggy ou limites de frequência recusam refresh manual imediato;
    // seguimos com os últimos dados já sincronizados na Pluggy.
    return { skipped: true, reason: err?.message || 'Atualização gerenciada automaticamente pelo Meu Pluggy.' }
  }
}

export async function getPluggyAccounts(itemId) {
  const query = `?itemId=${encodeURIComponent(itemId)}`
  try {
    const data = await pluggyAuthedFetch(`/accounts${query}`)
    return Array.isArray(data?.results) ? data.results : []
  } catch (err) {
    if (err instanceof HttpError && err.details?.upstreamStatus === 404) {
      const data = await pluggyAuthedFetch(`/v2/accounts${query}`)
      return Array.isArray(data?.results) ? data.results : []
    }
    throw err
  }
}

export async function getPluggyInvestments(itemId) {
  const query = `?itemId=${encodeURIComponent(itemId)}`
  try {
    const data = await pluggyAuthedFetch(`/investments${query}`)
    const list = Array.isArray(data?.results) ? data.results : []
    return list.map((inv) => ({
      id: String(inv.id || ''),
      name: String(inv.name || inv.code || 'Investimento').trim(),
      type: String(inv.type || inv.subtype || '').trim(),
      balance: Number(inv.balance ?? inv.amount ?? 0) || 0
    }))
  } catch {
    return []
  }
}

export async function getPluggyCreditCardBills(accountId) {
  try {
    const data = await pluggyAuthedFetch(`/bills?accountId=${encodeURIComponent(accountId)}`)
    const bills = Array.isArray(data?.results) ? data.results : []
    const billMonthMap = new Map()
    for (const bill of bills) {
      if (bill?.id && typeof bill.dueDate === 'string' && bill.dueDate.length >= 7) {
        billMonthMap.set(bill.id, bill.dueDate.slice(0, 7))
      }
    }
    return billMonthMap
  } catch {
    return new Map()
  }
}

export async function getPluggyTransactions(accountId, { dateFrom, dateTo }) {
  const MAX_PAGES = 40
  const results = []

  const v2Params = new URLSearchParams({ accountId })
  if (dateFrom) v2Params.set('dateFrom', dateFrom)
  if (dateTo) v2Params.set('dateTo', dateTo)

  try {
    let nextPath = `/v2/transactions?${v2Params.toString()}`
    let pages = 0

    while (nextPath && pages < MAX_PAGES) {
      pages += 1
      const pageData = await pluggyAuthedFetch(nextPath)
      if (Array.isArray(pageData?.results)) {
        results.push(...pageData.results)
      }

      if (!pageData?.next) {
        nextPath = null
      } else if (pageData.next.startsWith('http') || pageData.next.startsWith('/')) {
        nextPath = pageData.next
      } else if (pageData.next.startsWith('?')) {
        nextPath = `/v2/transactions${pageData.next}`
      } else {
        nextPath = `/v2/transactions?${pageData.next}`
      }
    }

    return results
  } catch (err) {
    // Fallback para o endpoint legado caso o ambiente/rota v2 responda 404
    if (!(err instanceof HttpError) || err.details?.upstreamStatus !== 404) {
      throw err
    }
  }

  let page = 1
  let totalPages = 1
  while (page <= totalPages && page <= MAX_PAGES) {
    const legacyParams = new URLSearchParams({
      accountId,
      pageSize: '500',
      page: String(page)
    })
    if (dateFrom) legacyParams.set('from', dateFrom)
    if (dateTo) legacyParams.set('to', dateTo)

    const pageData = await pluggyAuthedFetch(`/transactions?${legacyParams.toString()}`)
    if (Array.isArray(pageData?.results)) {
      results.push(...pageData.results)
    }
    totalPages = Number(pageData?.totalPages) || 1
    page += 1
  }

  return results
}

function normalizeText(value = '') {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function extractMerchantName(merchant) {
  if (!merchant) return ''
  if (typeof merchant === 'string') return merchant.trim()
  return String(merchant.name || merchant.businessName || '').trim()
}

function enrichRawDescription(tx, type) {
  const baseDesc = String(tx.description || tx.descriptionRaw || '').replace(/\s+/g, ' ').trim()
  const baseNorm = normalizeText(baseDesc)
  const merchantName = extractMerchantName(tx.merchant)
  const counterparty = String(
    (type === 'income' ? tx.paymentData?.payer?.name : tx.paymentData?.receiver?.name) || ''
  ).trim()

  const isGenericDesc =
    !baseNorm ||
    baseNorm === 'pix' ||
    baseNorm === 'pix enviado' ||
    baseNorm === 'pix recebido' ||
    baseNorm === 'transferencia enviada' ||
    baseNorm === 'transferencia recebida' ||
    baseNorm === 'transferencia enviada pelo pix' ||
    baseNorm === 'transferencia recebida pelo pix' ||
    baseNorm === 'compra no debito' ||
    baseNorm === 'compra no cartao' ||
    baseNorm === 'pagamento' ||
    baseNorm === 'pagamento de boleto'

  if (counterparty && !baseNorm.includes(normalizeText(counterparty))) {
    if (isGenericDesc) {
      return baseDesc ? `${baseDesc} - ${counterparty}` : counterparty
    }
  }

  if (merchantName && !baseNorm.includes(normalizeText(merchantName))) {
    if (isGenericDesc) {
      return baseDesc ? `${baseDesc} - ${merchantName}` : merchantName
    }
  }

  return baseDesc || merchantName || counterparty || 'Lançamento Open Finance'
}

function mapPluggyCategoryFallback(pluggyCategory = '') {
  const c = normalizeText(pluggyCategory)

  if (!c) return 'Outros'
  if (
    c.includes('food') ||
    c.includes('eating') ||
    c.includes('grocer') ||
    c.includes('supermarket') ||
    c.includes('restaurant') ||
    c.includes('aliment') ||
    c.includes('mercado')
  ) {
    return 'Alimentacao'
  }
  if (
    c.includes('transport') ||
    c.includes('taxi') ||
    c.includes('ride') ||
    c.includes('automotive') ||
    c.includes('fuel') ||
    c.includes('parking') ||
    c.includes('gas station')
  ) {
    return 'Transporte'
  }
  if (
    c.includes('health') ||
    c.includes('pharmac') ||
    c.includes('hospital') ||
    c.includes('doctor') ||
    c.includes('saude') ||
    c.includes('farmacia')
  ) {
    return 'Saude'
  }
  if (
    c.includes('housing') ||
    c.includes('rent') ||
    c.includes('utilit') ||
    c.includes('electric') ||
    c.includes('water') ||
    c.includes('moradia') ||
    c.includes('aluguel')
  ) {
    return 'Moradia'
  }
  if (
    c.includes('subscription') ||
    c.includes('stream') ||
    c.includes('digital') ||
    c.includes('telecom') ||
    c.includes('internet') ||
    c.includes('assinatura')
  ) {
    return 'Assinaturas'
  }
  if (
    c.includes('education') ||
    c.includes('school') ||
    c.includes('university') ||
    c.includes('book') ||
    c.includes('educacao')
  ) {
    return 'Educacao'
  }
  if (
    c.includes('entertainment') ||
    c.includes('leisure') ||
    c.includes('travel') ||
    c.includes('hotel') ||
    c.includes('cinema') ||
    c.includes('lazer') ||
    c.includes('viagem')
  ) {
    return 'Lazer'
  }
  if (
    c.includes('salary') ||
    c.includes('income') ||
    c.includes('payroll') ||
    c.includes('dividend') ||
    c.includes('salario')
  ) {
    return 'Salario'
  }
  if (c.includes('transfer') || c.includes('credit card payment') || c.includes('same person')) {
    return 'Transferencia'
  }
  if (c.includes('investment') || c.includes('saving')) {
    return 'Caixinha'
  }
  return 'Outros'
}

function isInvoicePaymentDescription(rawText = '', isCreditAccount = false) {
  const norm = normalizeText(rawText)

  if (isCreditAccount) {
    return (
      norm.includes('pagamento recebido') ||
      norm.includes('pagamento de fatura') ||
      norm.includes('pagamento fatura') ||
      norm.includes('payment received') ||
      norm.includes('credit card payment')
    )
  }

  return (
    norm.includes('pagamento de fatura') ||
    norm.includes('pagamento fatura') ||
    (norm.includes('fatura') && norm.includes('cartao')) ||
    norm.includes('credit card payment')
  )
}

function resolveInvoiceMonth(dateStr, closingDay, billId, billMonthMap) {
  if (billId && billMonthMap?.has(billId)) {
    return billMonthMap.get(billId)
  }
  const baseMonth = dateStr.slice(0, 7)
  const day = parseInt(dateStr.slice(8, 10), 10)
  const close = parseInt(closingDay, 10)
  if (close >= 1 && close <= 31 && day > close) {
    const dt = new Date(`${baseMonth}-01T12:00:00Z`)
    dt.setUTCMonth(dt.getUTCMonth() + 1)
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
  }
  return baseMonth
}

function extractDayFromIso(isoStr) {
  if (typeof isoStr !== 'string' || isoStr.length < 10) return null
  const day = parseInt(isoStr.slice(8, 10), 10)
  return day >= 1 && day <= 31 ? day : null
}

function detectBankPaymentMethod(tx, rawDesc) {
  const op = String(tx.paymentData?.paymentMethod || tx.operationType || '').toUpperCase()
  const norm = normalizeText(rawDesc)
  if (op.includes('PIX') || norm.includes('pix')) return 'pix'
  if (op.includes('TED') || op.includes('DOC') || op.includes('TRANSFER')) return 'transfer'
  if (op.includes('DEBIT') || op.includes('COMPRA') || op.includes('CARTAO')) return 'debit'
  return 'other'
}

export function isProbableManualDuplicate(candidate, existingManualRow) {
  if (!candidate || !existingManualRow) return false
  if (existingManualRow.date !== candidate.date) return false
  if (existingManualRow.type !== candidate.type) return false
  if (Math.abs(Number(existingManualRow.amount) - Number(candidate.amount)) > 0.005) return false

  const a = normalizeText(candidate.description)
  const b = normalizeText(existingManualRow.description)
  if (!a || !b) return false
  return a === b || a.includes(b) || b.includes(a)
}

function toFiniteMoneyOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? Number(num.toFixed(2)) : null
}

export function buildLocalAccountDraft({ pluggyAccount, connectorName, userId, nowIso }) {
  const isCredit = String(pluggyAccount.type || '').toUpperCase() === 'CREDIT'
  const rawBank = (pluggyAccount.marketingName || pluggyAccount.name || '').trim()
  const prefix = connectorName && !isMeuPluggyConnector(connectorName) ? connectorName.trim() : ''

  let displayName = rawBank || (isCredit ? 'Cartão Open Finance' : 'Conta Open Finance')
  if (prefix && !displayName.toLowerCase().includes(prefix.toLowerCase())) {
    displayName = `${prefix} - ${displayName}`
  }
  if (displayName.length > 60) {
    displayName = displayName.slice(0, 60).trim()
  }

  const creditData = pluggyAccount.creditData || {}
  const creditLimit = toFiniteMoneyOrNull(creditData.creditLimit)
  const availableCreditLimit = toFiniteMoneyOrNull(creditData.availableCreditLimit)
  const externalBalance = toFiniteMoneyOrNull(pluggyAccount.balance)
  const closingDay = extractDayFromIso(creditData.balanceCloseDate)
  const dueDay = extractDayFromIso(creditData.balanceDueDate)

  return {
    user_id: userId,
    name: displayName,
    kind: isCredit ? 'card' : 'account',
    card_type: isCredit ? 'credit' : null,
    credit_limit: isCredit && creditLimit && creditLimit > 0 ? creditLimit : null,
    closing_day: isCredit ? closingDay : null,
    due_day: isCredit ? dueDay : null,
    external_source: 'pluggy',
    external_id: String(pluggyAccount.id),
    external_balance: externalBalance,
    external_available_limit: isCredit && availableCreditLimit !== null ? Math.max(0, availableCreditLimit) : null,
    last_synced_at: nowIso
  }
}

export function mapPluggyTransaction({ tx, localAccount, pluggyAccount, userId, billMonthMap }) {
  if (!tx?.id) return null

  const dateStr = String(tx.date || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null

  const rawAmount = Number(tx.amount)
  const amount = Number(Math.abs(rawAmount).toFixed(2))
  if (!(amount > 0)) return null

  const isCreditAccount = String(pluggyAccount.type || '').toUpperCase() === 'CREDIT'
  const pluggyType = String(tx.type || '').toUpperCase()

  let type
  if (pluggyType === 'DEBIT') {
    type = 'expense'
  } else if (pluggyType === 'CREDIT') {
    type = 'income'
  } else {
    type = isCreditAccount ? (rawAmount >= 0 ? 'expense' : 'income') : (rawAmount < 0 ? 'expense' : 'income')
  }

  const enrichedDesc = enrichRawDescription(tx, type)
  const cleanedDescription = cleanTransactionDescription(enrichedDesc)
  const merchantName = extractMerchantName(tx.merchant)

  const isInvoicePayment =
    ((isCreditAccount && type === 'income') || (!isCreditAccount && type === 'expense')) &&
    isInvoicePaymentDescription(`${enrichedDesc} ${tx.descriptionRaw || ''} ${tx.category || ''}`, isCreditAccount)

  let category = 'Outros'
  if (isInvoicePayment) {
    category = 'Transferencia'
  } else {
    const rawGuessed = guessCategory(`${cleanedDescription} ${merchantName}`)
    const guessed = type === 'expense' && rawGuessed === 'Salario' ? 'Outros' : rawGuessed
    if (guessed !== 'Outros') {
      category = guessed
    } else {
      const pluggyCat = mapPluggyCategoryFallback(tx.category)
      category = type === 'expense' && pluggyCat === 'Salario' ? 'Outros' : pluggyCat
    }
  }

  let paymentMethod
  let affectsBalance = true
  let invoiceMonth = null

  if (isInvoicePayment) {
    // Evita dupla contagem de compras do cartão (que já entram com affects_balance = true)
    paymentMethod = 'transfer'
    affectsBalance = false
  } else if (isCreditAccount) {
    paymentMethod = type === 'expense' ? 'credit' : 'other'
    invoiceMonth = resolveInvoiceMonth(
      dateStr,
      localAccount.closing_day,
      tx.creditCardMetadata?.billId,
      billMonthMap
    )
  } else {
    paymentMethod = detectBankPaymentMethod(tx, `${enrichedDesc} ${tx.descriptionRaw || ''}`)
    if (paymentMethod === 'transfer' && category === 'Transferencia') {
      affectsBalance = false
    }
  }

  const installmentNumber = Number(tx.creditCardMetadata?.installmentNumber) || null
  const installmentTotal = Number(tx.creditCardMetadata?.totalInstallments) || null
  const hasInstallments = installmentTotal && installmentTotal > 1 && installmentNumber && installmentNumber >= 1

  return {
    user_id: userId,
    account_id: localAccount.id,
    type,
    description: cleanedDescription,
    amount,
    category,
    date: dateStr,
    affects_balance: affectsBalance,
    show_in_statement: true,
    payment_method: paymentMethod,
    invoice_month: invoiceMonth,
    is_invoice_payment: isInvoicePayment,
    is_paid: String(tx.status || '').toUpperCase() !== 'PENDING',
    installment_number: hasInstallments ? installmentNumber : null,
    installment_total: hasInstallments ? installmentTotal : null,
    external_source: 'pluggy',
    external_id: String(tx.id),
    external_account_id: String(pluggyAccount.id)
  }
}

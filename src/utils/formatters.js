const moneyFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
})

export const monthNames = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
]
export const monthShortNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const weekdayNames = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']

export const shortMonthFormatter = new Intl.DateTimeFormat('pt-BR', { month: 'short' })
export const compactNumber = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 })

/** "Hoje", "Ontem" ou "Segunda, 05 de out". */
export function dayGroupLabel(isoDate) {
  const today = localISODate()
  const yesterdayDate = new Date()
  yesterdayDate.setDate(yesterdayDate.getDate() - 1)
  if (isoDate === today) return 'Hoje'
  if (isoDate === localISODate(yesterdayDate)) return 'Ontem'
  const date = new Date(`${isoDate}T12:00:00`)
  return `${weekdayNames[date.getDay()]}, ${String(date.getDate()).padStart(2, '0')} de ${monthShortNames[date.getMonth()].toLowerCase()}`
}

export function greeting(date = new Date()) {
  const hour = date.getHours()
  const minute = date.getMinutes()
  const totalMinutes = hour * 60 + minute

  // Das 05:00 até 11:59 -> "Bom dia"
  if (totalMinutes >= 5 * 60 && totalMinutes < 12 * 60) {
    return 'Bom dia'
  }

  // Das 12:00 até 17:59 -> "Boa tarde"
  if (totalMinutes >= 12 * 60 && totalMinutes < 18 * 60) {
    return 'Boa tarde'
  }

  // Das 18:00 até 23:30 -> "Boa noite"
  if (totalMinutes >= 18 * 60 && totalMinutes <= 23 * 60 + 30) {
    return 'Boa noite'
  }

  // Acima de 23:30 até 04:59 (madrugada) -> "Olá"
  return 'Olá'
}

// Validação de força de senha (regra configurada no Supabase: 9+ chars, maiúscula, minúscula, número e símbolo)
export function validatePasswordStrength(pwd) {
  if (!pwd || pwd.length < 9) {
    return 'A senha deve ter no mínimo 9 caracteres.'
  }
  if (!/[a-z]/.test(pwd)) {
    return 'A senha deve conter pelo menos uma letra minúscula.'
  }
  if (!/[A-Z]/.test(pwd)) {
    return 'A senha deve conter pelo menos uma letra maiúscula.'
  }
  if (!/[0-9]/.test(pwd)) {
    return 'A senha deve conter pelo menos um número.'
  }
  if (!/[^a-zA-Z0-9]/.test(pwd)) {
    return 'A senha deve conter pelo menos um símbolo especial (ex.: @, #, $, !).'
  }
  return null
}

/** Variação percentual arredondada, ou null quando não há base de comparação. */
export function percentChange(current, previous) {
  if (!previous) return null
  return Math.round(((current - previous) / previous) * 100)
}

export function formatMoney(value, hide = false) {
  if (hide) return '••••••'
  const num = typeof value === 'number' ? value : Number(value) || 0
  return moneyFormatter.format(num)
}

export function localISODate(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getMonthKey(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}`
}

export function formatMonthName(monthKey) {
  if (!monthKey) return ''
  const [year, month] = monthKey.split('-').map(Number)
  if (!month || !year) return monthKey
  return `${monthNames[month - 1]} de ${year}`
}

export function changeMonth(monthKey, direction) {
  const date = new Date(`${monthKey}-01T12:00:00`)
  date.setMonth(date.getMonth() + direction)
  return getMonthKey(date)
}

export function getMonthRange(monthKey) {
  const [year, month] = monthKey.split('-').map(Number)
  const lastDay = new Date(year, month, 0).getDate()
  return {
    from: `${monthKey}-01`,
    to: `${monthKey}-${String(lastDay).padStart(2, '0')}`
  }
}

export function dateInMonth(monthKey, day) {
  const [year, month] = monthKey.split('-').map(Number)
  const safeDay = Math.min(day, new Date(year, month, 0).getDate())
  return `${monthKey}-${String(safeDay).padStart(2, '0')}`
}

export function formatDateLabel(isoDate) {
  if (!isoDate) return ''
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

export function formatShortDateLabel(isoDate, includeYear = false) {
  if (!isoDate) return ''
  const [year, month, day] = isoDate.split('-')
  if (!year || !month || !day) return isoDate
  return includeYear ? `${day}/${month}/${year.slice(-2)}` : `${day}/${month}`
}

export function shiftIsoDate(isoDate, deltaDays) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return localISODate()
  const dt = new Date(`${isoDate}T12:00:00Z`)
  dt.setUTCDate(dt.getUTCDate() + deltaDays)
  return dt.toISOString().slice(0, 10)
}

export function diffDaysInclusive(fromIso, toIso) {
  if (!fromIso || !toIso) return 1
  const a = new Date(`${fromIso}T12:00:00Z`)
  const b = new Date(`${toIso}T12:00:00Z`)
  const diff = Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000))
  return Math.max(1, diff + 1)
}

export function shiftCustomRange(range, direction = 1) {
  if (!range?.from || !range?.to) return range
  const span = diffDaysInclusive(range.from, range.to)
  const delta = span * (direction >= 0 ? 1 : -1)
  return {
    from: shiftIsoDate(range.from, delta),
    to: shiftIsoDate(range.to, delta)
  }
}

export function getPreviousCustomRange(range) {
  if (!range?.from || !range?.to) return null
  const span = diffDaysInclusive(range.from, range.to)
  return {
    from: shiftIsoDate(range.from, -span),
    to: shiftIsoDate(range.from, -1)
  }
}

export function formatCustomRangeLabel(fromIso, toIso, { compact = false } = {}) {
  if (!fromIso || !toIso) return ''
  if (fromIso === toIso) return formatDateLabel(fromIso)
  const sameYear = fromIso.slice(0, 4) === toIso.slice(0, 4)
  if (compact) {
    return sameYear
      ? `${formatShortDateLabel(fromIso)} – ${formatShortDateLabel(toIso, true)}`
      : `${formatShortDateLabel(fromIso, true)} – ${formatShortDateLabel(toIso, true)}`
  }
  return `${formatDateLabel(fromIso)} a ${formatDateLabel(toIso)}`
}

export function formatAmountInput(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (!digits) return ''
  return (Number(digits) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function amountToInput(value) {
  if (value === '' || value == null) return ''
  return formatAmountInput(Math.round(Number(value) * 100))
}

export function inputToAmount(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits ? Number(digits) / 100 : 0
}

export function searchableText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/**
 * Determina o mês da fatura ('YYYY-MM') com base na data da compra e no dia de fechamento.
 * Se o dia da compra for maior que o dia de fechamento, a compra entra na próxima fatura.
 */
export function calculateInvoiceMonth(purchaseDateStr, closingDay) {
  if (!purchaseDateStr) return getMonthKey()
  const parts = purchaseDateStr.split('-')
  if (parts.length < 3) return getMonthKey()
  const [yearStr, monthStr, dayStr] = parts
  const baseMonth = `${yearStr}-${monthStr}`
  const day = parseInt(dayStr, 10)
  const close = parseInt(closingDay, 10)

  if (close && day > close) {
    return changeMonth(baseMonth, 1)
  }
  return baseMonth
}

/**
 * Retorna o mês contábil ('YYYY-MM') do lançamento:
 * para itens de cartão vinculados a uma fatura (`invoice_month`), respeita o mês da fatura
 * preservando `date` como a data real da compra.
 */
export function getEffectiveMonth(item) {
  if (!item) return ''
  if (typeof item.invoice_month === 'string' && /^\d{4}-\d{2}$/.test(item.invoice_month)) {
    return item.invoice_month
  }
  return typeof item.date === 'string' ? item.date.slice(0, 7) : ''
}

/**
 * Define se um lançamento é neutro (ex.: Reserva / Transferência entre contas)
 * Compras no cartão de crédito (payment_method === 'credit') NÃO são neutras:
 * elas devem somar normalmente nas Saídas, Categorias, Orçamentos e Gráficos do mês da fatura.
 */
export function isNeutralEntry(item) {
  if (!item) return false
  if (item.is_invoice_payment) return true
  if (item.category === 'Transferencia') return true
  if (item.payment_method === 'transfer') {
    return item.affects_balance === false || Boolean(item.transfer_group_id)
  }
  if (item.payment_method === 'credit') return false
  return item.affects_balance === false
}

/**
 * Identifica se o lançamento é uma despesa no cartão de crédito
 */
export function isCreditEntry(item, account) {
  if (!item || item.type !== 'expense') return false
  if (item.payment_method === 'credit') return true
  if (account?.kind === 'card' && account?.card_type !== 'debit' && item.payment_method !== 'debit') {
    return true
  }
  return false
}

// Persistência local complementar para status Pago/Pendente (garante funcionamento mesmo sem migração SQL)
const PAID_STORAGE_PREFIX = 'sc_tx_paid_status'
export function getSavedPaidStatusMap(userId = 'default') {
  try {
    const raw = localStorage.getItem(`${PAID_STORAGE_PREFIX}_${userId}`)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function savePaidStatusLocal(userId = 'default', txIds = [], isPaid = true) {
  try {
    const current = getSavedPaidStatusMap(userId)
    const ids = Array.isArray(txIds) ? txIds : [txIds]
    ids.forEach((id) => {
      if (id) current[id] = Boolean(isPaid)
    })
    localStorage.setItem(`${PAID_STORAGE_PREFIX}_${userId}`, JSON.stringify(current))
    return current
  } catch {
    return {}
  }
}

export function resolveIsPaid(item, paidMap = {}) {
  if (!item) return true
  if (item.id && Object.prototype.hasOwnProperty.call(paidMap, item.id)) {
    return Boolean(paidMap[item.id])
  }
  if (typeof item.is_paid === 'boolean') {
    return item.is_paid
  }
  return true
}

// Persistência local complementar para Limite de Cartão de Crédito
const CARD_LIMIT_PREFIX = 'sc_card_limits'
export function getSavedCardLimits(userId = 'default') {
  try {
    const raw = localStorage.getItem(`${CARD_LIMIT_PREFIX}_${userId}`)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function saveCardLimitLocal(userId = 'default', accountId, limitValue) {
  if (!accountId) return
  try {
    const current = getSavedCardLimits(userId)
    if (limitValue && Number(limitValue) > 0) {
      current[accountId] = Number(limitValue)
    } else {
      delete current[accountId]
    }
    localStorage.setItem(`${CARD_LIMIT_PREFIX}_${userId}`, JSON.stringify(current))
  } catch {}
}

// Persistência local para controle de Faturas Pagas no mês
const PAID_INVOICES_PREFIX = 'sc_paid_invoices'
export function getPaidInvoicesMap(userId = 'default') {
  try {
    const raw = localStorage.getItem(`${PAID_INVOICES_PREFIX}_${userId}`)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function setInvoicePaidStatus(userId = 'default', cardId, monthKey, isPaid) {
  if (!cardId || !monthKey) return {}
  try {
    const current = getPaidInvoicesMap(userId)
    const key = `${cardId}_${monthKey}`
    if (isPaid) {
      current[key] = new Date().toISOString()
    } else {
      delete current[key]
    }
    localStorage.setItem(`${PAID_INVOICES_PREFIX}_${userId}`, JSON.stringify(current))
    return { ...current }
  } catch {
    return {}
  }
}

// Persistência local complementar para vínculo Cartão -> Conta Bancária (parent_account_id)
const ACCOUNT_PARENT_PREFIX = 'sc_account_parents'
export function getSavedAccountParents(userId = 'default') {
  try {
    const raw = localStorage.getItem(`${ACCOUNT_PARENT_PREFIX}_${userId}`)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function saveAccountParentLocal(userId = 'default', accountId, parentAccountId) {
  if (!accountId) return
  try {
    const current = getSavedAccountParents(userId)
    if (parentAccountId && parentAccountId !== accountId) {
      current[accountId] = parentAccountId
    } else {
      delete current[accountId]
    }
    localStorage.setItem(`${ACCOUNT_PARENT_PREFIX}_${userId}`, JSON.stringify(current))
  } catch {}
}

export function removeAccountParentLocal(userId = 'default', accountId) {
  if (!accountId) return
  try {
    const current = getSavedAccountParents(userId)
    delete current[accountId]
    for (const [childId, parentId] of Object.entries(current)) {
      if (parentId === accountId) {
        delete current[childId]
      }
    }
    localStorage.setItem(`${ACCOUNT_PARENT_PREFIX}_${userId}`, JSON.stringify(current))
  } catch {}
}

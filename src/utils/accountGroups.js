import { resolveBankLogo } from '../constants/bankLogos'

const GENERIC_BANK_LOGOS = new Set([
  '',
  'banco',
  'cartao',
  'dinheiro',
  'poupanca',
  'investimento'
])

function accountSortWeight(acc) {
  if (acc.kind !== 'card') return 0
  if (acc.card_type === 'debit') return 1
  return 2
}

function summarizeGroupAccounts(items) {
  const bankCount = items.filter((a) => a.kind !== 'card').length
  const debitCount = items.filter((a) => a.kind === 'card' && a.card_type === 'debit').length
  const creditCount = items.filter((a) => a.kind === 'card' && a.card_type !== 'debit').length

  const parts = []
  if (bankCount > 0) parts.push(`${bankCount} ${bankCount === 1 ? 'conta' : 'contas'}`)
  if (creditCount > 0) parts.push(`${creditCount} ${creditCount === 1 ? 'crédito' : 'créditos'}`)
  if (debitCount > 0) parts.push(`${debitCount} ${debitCount === 1 ? 'débito' : 'débitos'}`)
  return parts.join(' + ') || `${items.length} itens`
}

/**
 * Agrupa contas e cartões por banco/instituição, priorizando:
 * 1) Vínculo explícito via `parent_account_id` (cartão -> conta bancária)
 * 2) Mesma instituição financeira real identificada pela logo/nome (ex.: Nubank, Santander, Itaú)
 */
export function buildAccountBankGroups(accounts = []) {
  const list = Array.isArray(accounts) ? accounts : []
  if (list.length === 0) return []

  const byId = new Map(list.map((acc) => [acc.id, acc]))
  const hasChildren = new Set()
  for (const acc of list) {
    if (acc.parent_account_id && acc.parent_account_id !== acc.id && byId.has(acc.parent_account_id)) {
      hasChildren.add(acc.parent_account_id)
    }
  }

  const groupMap = new Map()

  for (const acc of list) {
    const ownBank = resolveBankLogo(acc.logo, acc.name, acc.kind)
    const parent =
      acc.parent_account_id && acc.parent_account_id !== acc.id
        ? byId.get(acc.parent_account_id) || null
        : null
    const parentBank = parent ? resolveBankLogo(parent.logo, parent.name, parent.kind) : null

    let key
    let label
    let logoId

    if (parent) {
      if (parentBank && !GENERIC_BANK_LOGOS.has(parentBank.id)) {
        key = `bank:${parentBank.id}`
        label = parentBank.displayName || parentBank.name
        logoId = parentBank.id
      } else {
        key = `parent:${parent.id}`
        label = parent.name
        logoId = parent.logo || parentBank?.id || 'banco'
      }
    } else if (ownBank && !GENERIC_BANK_LOGOS.has(ownBank.id)) {
      key = `bank:${ownBank.id}`
      label = ownBank.displayName || ownBank.name
      logoId = ownBank.id
    } else if (hasChildren.has(acc.id)) {
      key = `parent:${acc.id}`
      label = acc.name
      logoId = acc.logo || ownBank?.id || 'banco'
    } else {
      key = `single:${acc.id}`
      label = acc.name
      logoId = acc.logo || ownBank?.id || 'banco'
    }

    if (!groupMap.has(key)) {
      groupMap.set(key, {
        id: `group:${key}`,
        key,
        label,
        logo: logoId,
        accounts: []
      })
    }
    groupMap.get(key).accounts.push(acc)
  }

  return [...groupMap.values()].map((group) => {
    const sorted = [...group.accounts].sort((a, b) => accountSortWeight(a) - accountSortWeight(b))
    return {
      ...group,
      accounts: sorted,
      accountIds: sorted.map((a) => a.id),
      isMulti: sorted.length >= 2,
      subtitle: summarizeGroupAccounts(sorted)
    }
  })
}

/**
 * Converte um valor de filtro ('all', 'group:...', ou UUID de conta)
 * em um Set de IDs de contas/cartões válidos (ou null para "todas").
 */
export function resolveSelectedAccountIds(filterValue, accounts = []) {
  if (!filterValue || filterValue === 'all' || filterValue === 'ALL') {
    return null
  }

  if (String(filterValue).startsWith('group:')) {
    const groups = buildAccountBankGroups(accounts)
    const found = groups.find((g) => g.id === filterValue)
    return found ? new Set(found.accountIds) : null
  }

  const exists = (accounts || []).some((a) => a.id === filterValue)
  return exists ? new Set([filterValue]) : null
}

/**
 * Retorna metadados de exibição para o filtro de conta/banco atualmente selecionado.
 */
export function getAccountFilterInfo(filterValue, accounts = []) {
  if (!filterValue || filterValue === 'all' || filterValue === 'ALL') {
    return { kind: 'all', label: 'Todas as contas', account: null, group: null }
  }

  if (String(filterValue).startsWith('group:')) {
    const groups = buildAccountBankGroups(accounts)
    const group = groups.find((g) => g.id === filterValue)
    if (group) {
      return {
        kind: 'group',
        label: `${group.label} (Completo)`,
        shortLabel: group.label,
        account: null,
        group
      }
    }
    return { kind: 'all', label: 'Todas as contas', account: null, group: null }
  }

  const account = (accounts || []).find((a) => a.id === filterValue) || null
  if (!account) {
    return { kind: 'all', label: 'Todas as contas', account: null, group: null }
  }
  return {
    kind: 'single',
    label: account.name,
    account,
    group: null
  }
}

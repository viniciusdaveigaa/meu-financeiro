import { useState, useEffect, useRef, useMemo } from 'react'
import { AlertCircle, Bookmark, CreditCard, PiggyBank, Plus, Target } from 'lucide-react'
import { Analytics } from '@vercel/analytics/react'
import { configured, supabase } from './supabase'
import { PrivacyProvider } from './context/PrivacyContext'
import { CategoryProvider, useCategories } from './context/CategoryContext'
import { DialogProvider, useAppDialog } from './components/Dialog'
import { Auth } from './components/Auth'
import { Header } from './components/Header'
import { MonthPicker } from './components/MonthPicker'
import { AccountFilterPicker } from './components/AccountFilterPicker'
import { MetricCards } from './components/MetricCards'
import { FinancialPulse } from './components/FinancialPulse'
import { FlowChart } from './components/FlowChart'
import { CategoryBreakdown } from './components/CategoryBreakdown'
import { TransactionList } from './components/TransactionList'
import { TransactionModal } from './components/TransactionModal'
import { BudgetPanel } from './components/BudgetPanel'
import { SavingsPanel, prefetchSavings } from './components/SavingsPanel'
import { AdvancedPanel } from './components/AdvancedPanel'
import { CategoryManager } from './components/CategoryManager'
import { UsageGuide } from './components/UsageGuide'
import { SettingsModal } from './components/SettingsModal'
import { PrivacyTermsModal } from './components/PrivacyTermsModal'
import { ThemeCustomizationModal } from './components/ThemeCustomizationModal'
import { ConsentPromptModal } from './components/ConsentPromptModal'
import { NewsPopup } from './components/NewsPopup'
import { NewsHistoryModal } from './components/NewsHistoryModal'
import { SignOutScreen } from './components/SignOutScreen'
import { MobileNav } from './components/MobileNav'
import { Logo } from './components/ui'
import { checkUserConsentStatus, recordUserConsent } from './utils/consentService'
import {
  fetchAppUpdates,
  markUpdateAsRead,
  markAllUpdatesAsRead
} from './utils/updatesService'
import { syncUserTheme, getSavedTheme } from './utils/theme'

import {
  getMonthKey,
  getMonthRange,
  getEffectiveMonth,
  changeMonth,
  dateInMonth,
  greeting,
  isNeutralEntry,
  getSavedPaidStatusMap,
  savePaidStatusLocal,
  getSavedCardLimits,
  getSavedAccountParents,
  getPreviousCustomRange,
  formatCustomRangeLabel,
  resolveIsPaid
} from './utils/formatters'
import { resolveSelectedAccountIds } from './utils/accountGroups'
import { getSavedAccountLogos, resolveBankLogo } from './constants/bankLogos'
import { FinancialAccountsHub } from './components/FinancialAccountsHub'
import { OpenFinanceModal } from './components/OpenFinanceModal'

function calculateTotal(items, type) {
  return items
    .filter((item) => item.type === type && !isNeutralEntry(item))
    .reduce((sum, item) => sum + Number(item.amount), 0)
}

function MainDashboard({ session, onSignOut }) {
  const dialog = useAppDialog()
  const { categories } = useCategories()

  // App tabs: 'dashboard' | 'transactions' | 'planning' | 'guide'
  const [activeTab, setActiveTab] = useState('dashboard')
  const [planningSubTab, setPlanningSubTab] = useState('accounts') // 'accounts' | 'savings' | 'categories' | 'budgets'
  const [visitedPlanningTabs, setVisitedPlanningTabs] = useState(() => new Set(['accounts']))
  const [month, setMonth] = useState(getMonthKey(new Date()))
  const [customRange, setCustomRange] = useState(null) // null | { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
  const [dashboardAccountId, setDashboardAccountId] = useState('all')

  const handleSelectMonth = (nextMonth) => {
    setCustomRange(null)
    setMonth(nextMonth)
  }

  const handleCustomRangeChange = (nextRange) => {
    if (nextRange?.from && nextRange?.to) {
      setCustomRange(nextRange)
      setMonth(nextRange.to.slice(0, 7))
    } else {
      setCustomRange(null)
    }
  }

  useEffect(() => {
    setVisitedPlanningTabs((prev) => {
      if (prev.has(planningSubTab)) return prev
      const next = new Set(prev)
      next.add(planningSubTab)
      return next
    })
  }, [planningSubTab])

  // Data states
  const [entries, setEntries] = useState([])
  const [allEntries, setAllEntries] = useState([])
  const [previousCustomEntries, setPreviousCustomEntries] = useState([])
  const [budgets, setBudgets] = useState([])
  const [accounts, setAccounts] = useState([])
  const [recurring, setRecurring] = useState([])
  const [paidMap, setPaidMap] = useState(() => getSavedPaidStatusMap(session?.user?.id))
  const [externalTxFilter, setExternalTxFilter] = useState(null)
  const [budgetReady, setBudgetReady] = useState(true)
  const [advancedReady, setAdvancedReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [modal, setModal] = useState(null)
  const [settingsModalOpen, setSettingsModalOpen] = useState(false)
  const [openFinanceModalOpen, setOpenFinanceModalOpen] = useState(false)
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false)
  const [customizationModalOpen, setCustomizationModalOpen] = useState(false)
  const [userName, setUserName] = useState(() => session?.user?.user_metadata?.full_name || session?.user?.user_metadata?.name || '')

  // Consent & Terms gate states
  const [consentRequired, setConsentRequired] = useState(false)
  const [isConsentUpdate, setIsConsentUpdate] = useState(false)
  const [previousConsent, setPreviousConsent] = useState(null)

  // News and Updates system states
  const [newsPopupOpen, setNewsPopupOpen] = useState(false)
  const [newsHistoryOpen, setNewsHistoryOpen] = useState(false)
  const [appUpdates, setAppUpdates] = useState([])
  const [unreadNewsCount, setUnreadNewsCount] = useState(0)

  // Sincronização do Consentimento
  useEffect(() => {
    if (!session?.user?.id) return

    let isMounted = true
    const checkConsent = async () => {
      try {
        const status = await checkUserConsentStatus(session.user.id)
        if (!isMounted) return
        if (!status.hasValidConsent) {
          setConsentRequired(true)
          setIsConsentUpdate(Boolean(status.isUpdatePrompt))
          setPreviousConsent(status.latestConsent)
        } else {
          setConsentRequired(false)
        }
      } catch (err) {
        console.error('Erro ao verificar consentimento:', err)
      }
    }

    checkConsent()

    const onConsentChanged = () => checkConsent()
    window.addEventListener('consent-updated', onConsentChanged)
    return () => {
      isMounted = false
      window.removeEventListener('consent-updated', onConsentChanged)
    }
  }, [session?.user?.id])

  const handleAcceptConsent = async () => {
    if (!session?.user?.id) return
    await recordUserConsent(session.user.id)
    setConsentRequired(false)
    setTimeout(() => {
      loadNews()
    }, 400)
  }

  // Sincronização de preferências de tema do usuário entre dispositivos
  useEffect(() => {
    if (session?.user?.id) {
      syncUserTheme(session.user.id)
    }
  }, [session?.user?.id])

  // Sincronização de Novidades
  const loadNews = async () => {
    if (!session?.user?.id) return
    try {
      const res = await fetchAppUpdates(session.user.id)
      setAppUpdates(res.updates)
      setUnreadNewsCount(res.unreadCount)

      // Abertura automática quando houver novidades não lidas ainda não apresentadas nesta versão
      if (res.unreadCount > 0 && res.updates.length > 0 && !consentRequired) {
        const latestUpdate = res.updates[0]
        const lastPromptedKey = `sc_news_last_prompted_${session.user.id}`
        const lastPromptedId = localStorage.getItem(lastPromptedKey)
        if (lastPromptedId !== latestUpdate.id) {
          localStorage.setItem(lastPromptedKey, latestUpdate.id)
          setTimeout(() => {
            setNewsPopupOpen(true)
          }, 850)
        }
      }
    } catch (err) {
      console.error('Erro ao carregar novidades:', err)
    }
  }

  useEffect(() => {
    loadNews()

    const onNewsChanged = () => loadNews()
    window.addEventListener('news-updated', onNewsChanged)
    return () => {
      window.removeEventListener('news-updated', onNewsChanged)
    }
  }, [session?.user?.id, consentRequired])

  const handleMarkUpdateAsRead = async (updateId) => {
    if (!session?.user?.id) return
    await markUpdateAsRead(session.user.id, updateId)
    setAppUpdates((prev) =>
      prev.map((u) => (u.id === updateId ? { ...u, isRead: true } : u))
    )
    setUnreadNewsCount((prev) => Math.max(0, prev - 1))
  }

  const handleMarkAllUpdatesAsRead = async () => {
    if (!session?.user?.id || !appUpdates.length) return
    const ids = appUpdates.map((u) => u.id)
    await markAllUpdatesAsRead(session.user.id, ids)
    setAppUpdates((prev) => prev.map((u) => ({ ...u, isRead: true })))
    setUnreadNewsCount(0)
  }

  const loadConfig = async () => {
    if (!session?.user?.id) return
    try {
      const [accountsRes, recurringRes] = await Promise.all([
        supabase.from('accounts').select('*').order('created_at'),
        supabase
          .from('recurring_transactions')
          .select('*')
          .order('created_at', { ascending: false })
      ])

      setAdvancedReady(!accountsRes.error && !recurringRes.error)
      if (!accountsRes.error) {
        const localLogos = getSavedAccountLogos(session.user.id)
        const localLimits = getSavedCardLimits(session.user.id)
        const localParents = getSavedAccountParents(session.user.id)
        const accountsWithLogos = (accountsRes.data || []).map((acc) => ({
          ...acc,
          logo: acc.logo || localLogos[acc.id] || resolveBankLogo('', acc.name, acc.kind).id,
          credit_limit: Number(acc.credit_limit) || Number(localLimits[acc.id]) || 0,
          parent_account_id: acc.parent_account_id || localParents[acc.id] || null
        }))
        setAccounts(accountsWithLogos)
      }
      if (!recurringRes.error) {
        setRecurring(recurringRes.data || [])
      }
    } catch {}
  }

  useEffect(() => {
    if (!session?.user?.id) return
    const metaName = session.user.user_metadata?.full_name || session.user.user_metadata?.name
    if (metaName) setUserName(metaName)
    setPaidMap(getSavedPaidStatusMap(session.user.id))

    supabase
      .from('profiles')
      .select('name')
      .eq('id', session.user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.name) {
          setUserName(data.name)
        } else if (metaName) {
          supabase
            .from('profiles')
            .upsert({ id: session.user.id, name: metaName })
            .catch(() => {})
        }
      })

    // Carrega contas e regras de recorrência na inicialização
    loadConfig()

    // Pré-carrega caixinhas em segundo plano para abertura instantânea (0ms)
    const prefetchTimer = setTimeout(() => {
      prefetchSavings()
    }, 800)

    return () => clearTimeout(prefetchTimer)
  }, [session?.user?.id])

  // Auto-gera lançamentos recorrentes ao abrir o app ou trocar de mês (sem depender de abrir a aba Planejamento)
  useEffect(() => {
    const runAutoRecurring = async () => {
      if (!recurring.length || window.__generatingRecurringLock) return
      const targetMonth = `${month}-01`
      const due = recurring.filter(
        (item) =>
          item.active &&
          item.start_date <= targetMonth &&
          (!item.last_generated_month || item.last_generated_month < targetMonth)
      )

      if (!due.length) return
      window.__generatingRecurringLock = true
      try {
        const allRows = []
        const itemIdsToUpdate = []

        for (const item of due) {
          const lastMonth = (
            item.last_generated_month || `${item.start_date.slice(0, 7)}-01`
          ).slice(0, 7)
          let cursor = changeMonth(lastMonth, 1)

          while (cursor <= month) {
            allRows.push({
              user_id: item.user_id,
              account_id: item.account_id,
              type: item.type,
              description: item.description,
              amount: item.amount,
              category: item.category,
              date: dateInMonth(cursor, item.day_of_month)
            })
            cursor = changeMonth(cursor, 1)
          }
          itemIdsToUpdate.push(item.id)
        }

        if (allRows.length > 0) {
          const { error: insertErr } = await supabase.from('transactions').insert(allRows)
          if (!insertErr) {
            await Promise.all(
              itemIdsToUpdate.map((id) =>
                supabase
                  .from('recurring_transactions')
                  .update({ last_generated_month: targetMonth })
                  .eq('id', id)
              )
            )
            await loadConfig()
            await loadData()
          }
        }
      } catch (err) {
        console.error('Erro ao gerar recorrências automáticas:', err)
      } finally {
        window.__generatingRecurringLock = false
      }
    }

    runAutoRecurring()
  }, [recurring, month])

  const loadSeqRef = useRef(0)

  const fetchTransactionsRange = async (fromDate, toDate) => {
    const PAGE_SIZE = 1000
    const allRows = []
    let from = 0

    while (true) {
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .gte('date', fromDate)
        .lte('date', toDate)
        .order('date', { ascending: true })
        .range(from, from + PAGE_SIZE - 1)

      if (error) return { data: null, error }
      if (!data || data.length === 0) break
      allRows.push(...data)
      if (data.length < PAGE_SIZE) break
      from += PAGE_SIZE
    }

    return { data: allRows, error: null }
  }

  const loadData = async (refreshConfig = false) => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setLoadError('')
    const anchorMonth = customRange?.to ? customRange.to.slice(0, 7) : month
    const range = getMonthRange(anchorMonth)
    const oldestWindowMonth = changeMonth(anchorMonth, -11)
    const prevCustom = customRange ? getPreviousCustomRange(customRange) : null
    // Margem de 1 mês nas pontas para capturar compras de cartão cuja fatura (invoice_month) cai na janela
    const baseFetchFrom = `${changeMonth(oldestWindowMonth, -1)}-01`
    const baseFetchTo = getMonthRange(changeMonth(anchorMonth, 1)).to
    const fetchFrom = [baseFetchFrom, customRange?.from, prevCustom?.from].filter(Boolean).sort()[0]
    const fetchTo = [baseFetchTo, customRange?.to].filter(Boolean).sort().at(-1)

    try {
      const [historicRes, budgetRes] = await Promise.all([
        fetchTransactionsRange(fetchFrom, fetchTo),
        supabase
          .from('budgets')
          .select('*')
          .eq('month', `${anchorMonth}-01`)
      ])

      if (seq !== loadSeqRef.current) return

      if (historicRes.error) {
        setLoadError('Não foi possível carregar as informações do período. Tente novamente.')
      }

      if (!historicRes.error) {
        const fetched = historicRes.data || []
        const periodEntries = (
          customRange?.from && customRange?.to
            ? fetched.filter((item) => item.date >= customRange.from && item.date <= customRange.to)
            : fetched.filter((item) => getEffectiveMonth(item) === month)
        ).sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            (b.created_at || '').localeCompare(a.created_at || '')
        )

        const prevCustomRows = prevCustom
          ? fetched.filter((item) => item.date >= prevCustom.from && item.date <= prevCustom.to)
          : []

        const windowEntries = fetched.filter((item) => {
          const eff = getEffectiveMonth(item)
          return eff >= oldestWindowMonth && eff <= anchorMonth
        })

        setEntries(periodEntries)
        setPreviousCustomEntries(prevCustomRows)
        setAllEntries([
          ...windowEntries,
          { date: range.to, type: 'marker', amount: 0 }
        ])
      }

      if (budgetRes.error) {
        setBudgetReady(false)
        setBudgets([])
      } else {
        setBudgetReady(true)
        setBudgets(budgetRes.data || [])
      }

      if (refreshConfig) {
        loadConfig()
      }
    } catch {
      if (seq === loadSeqRef.current) {
        setLoadError('Não foi possível conectar ao banco de dados.')
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    loadData()
  }, [month, customRange?.from, customRange?.to])

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
  }, [activeTab])

  useEffect(() => {
    const handleFinanceRefresh = () => {
      loadData()
      loadConfig()
    }
    const handleConfigRefresh = () => {
      loadConfig()
    }

    window.addEventListener('finance-data-changed', handleFinanceRefresh)
    window.addEventListener('account-logos-changed', handleConfigRefresh)
    window.addEventListener('recurring-data-changed', handleConfigRefresh)
    return () => {
      window.removeEventListener('finance-data-changed', handleFinanceRefresh)
      window.removeEventListener('account-logos-changed', handleConfigRefresh)
      window.removeEventListener('recurring-data-changed', handleConfigRefresh)
    }
  }, [month, customRange?.from, customRange?.to])

  // Keyboard shortcut 'N' for new transaction
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (document.querySelector('.dialog-backdrop') || document.querySelector('.modal-backdrop')) return
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return
      if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        setModal({})
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const selectedAccountIds = useMemo(
    () => resolveSelectedAccountIds(dashboardAccountId, accounts),
    [dashboardAccountId, accounts]
  )

  // Reseta o filtro do painel caso a conta ou grupo selecionado tenha sido removido
  useEffect(() => {
    if (dashboardAccountId !== 'all' && accounts.length > 0 && !selectedAccountIds) {
      setDashboardAccountId('all')
    }
  }, [accounts, dashboardAccountId, selectedAccountIds])

  // Dados filtrados para a aba Visão Geral (suporta conta individual ou banco completo)
  const dashboardEntries = useMemo(() => {
    if (!selectedAccountIds) return entries
    return entries.filter((item) => selectedAccountIds.has(item.account_id))
  }, [entries, selectedAccountIds])

  const dashboardAllEntries = useMemo(() => {
    if (!selectedAccountIds) return allEntries
    return allEntries.filter((item) => item.type === 'marker' || selectedAccountIds.has(item.account_id))
  }, [allEntries, selectedAccountIds])

  const dashboardAccounts = useMemo(() => {
    if (!selectedAccountIds) return accounts
    return accounts.filter((acc) => selectedAccountIds.has(acc.id))
  }, [accounts, selectedAccountIds])

  // Calculations (escopo da Visão Geral)
  const incomes = useMemo(() => calculateTotal(dashboardEntries, 'income'), [dashboardEntries])
  const expenses = useMemo(() => calculateTotal(dashboardEntries, 'expense'), [dashboardEntries])

  const previousKey = changeMonth(month, -1)
  const previousEntries = useMemo(() => {
    if (customRange?.from && customRange?.to) {
      if (!selectedAccountIds) return previousCustomEntries
      return previousCustomEntries.filter((item) => selectedAccountIds.has(item.account_id))
    }
    return dashboardAllEntries.filter((item) => item.type !== 'marker' && getEffectiveMonth(item) === previousKey)
  }, [customRange, previousCustomEntries, selectedAccountIds, dashboardAllEntries, previousKey])
  const previousIncomes = useMemo(() => calculateTotal(previousEntries, 'income'), [previousEntries])
  const previousExpenses = useMemo(() => calculateTotal(previousEntries, 'expense'), [previousEntries])

  const allKnownCategories = useMemo(() => {
    const fromEntries = entries.map((e) => e.category).filter(Boolean)
    return Array.from(new Set([...categories, ...fromEntries]))
  }, [categories, entries])

  // Mantém totais globais para o painel de Orçamentos (aba Planejamento)
  const globalExpensesByCategory = useMemo(() => {
    return Object.fromEntries(
      allKnownCategories.map((cat) => [
        cat,
        entries
          .filter(
            (item) =>
              item.type === 'expense' &&
              !isNeutralEntry(item) &&
              item.category === cat
          )
          .reduce((sum, item) => sum + Number(item.amount), 0)
      ])
    )
  }, [entries, allKnownCategories])

  const expensesByCategory = useMemo(() => {
    if (dashboardAccountId === 'all') return globalExpensesByCategory
    return Object.fromEntries(
      allKnownCategories.map((cat) => [
        cat,
        dashboardEntries
          .filter(
            (item) =>
              item.type === 'expense' &&
              !isNeutralEntry(item) &&
              item.category === cat
          )
          .reduce((sum, item) => sum + Number(item.amount), 0)
      ])
    )
  }, [dashboardAccountId, globalExpensesByCategory, dashboardEntries, allKnownCategories])

  const groupedCategories = useMemo(() => {
    return allKnownCategories
      .map((cat) => ({ category: cat, amount: expensesByCategory[cat] || 0 }))
      .filter((item) => item.amount > 0)
  }, [allKnownCategories, expensesByCategory])

  // Fallback gracioso caso colunas novas ainda não tenham sido migradas no Supabase
  const safeInsert = async (table, rows) => {
    let res = await supabase.from(table).insert(rows).select()
    if (
      res.error &&
      (res.error.message?.includes('payment_method') ||
        res.error.message?.includes('invoice_month') ||
        res.error.message?.includes('show_in_statement') ||
        res.error.message?.includes('is_paid') ||
        res.error.message?.includes('transfer_group_id'))
    ) {
      const stripCols = ({
        payment_method,
        invoice_month,
        show_in_statement,
        is_paid,
        transfer_group_id,
        ...rest
      }) => rest
      const cleanRows = Array.isArray(rows) ? rows.map(stripCols) : stripCols(rows)
      res = await supabase.from(table).insert(cleanRows).select()
    }
    return res
  }

  const safeUpdate = async (table, data, matchCol, matchVal) => {
    let res = await supabase.from(table).update(data).eq(matchCol, matchVal).select()
    if (
      res.error &&
      (res.error.message?.includes('payment_method') ||
        res.error.message?.includes('invoice_month') ||
        res.error.message?.includes('show_in_statement') ||
        res.error.message?.includes('is_paid') ||
        res.error.message?.includes('transfer_group_id'))
    ) {
      const {
        payment_method,
        invoice_month,
        show_in_statement,
        is_paid,
        transfer_group_id,
        ...rest
      } = data
      res = await supabase.from(table).update(rest).eq(matchCol, matchVal).select()
    }
    return res
  }

  // Save transaction handler
  const saveTransaction = async (draft) => {
    // 0. Transferência entre contas
    if (draft.type === 'transfer') {
      const transferGroupId = crypto.randomUUID()
      const transferRows = [
        {
          user_id: session.user.id,
          type: 'expense',
          description: draft.description,
          amount: draft.amount,
          category: 'Transferencia',
          date: draft.date,
          account_id: draft.account_id || null,
          affects_balance: false,
          show_in_statement: true,
          payment_method: 'transfer',
          is_paid: true,
          transfer_group_id: transferGroupId
        },
        {
          user_id: session.user.id,
          type: 'income',
          description: draft.description,
          amount: draft.amount,
          category: 'Transferencia',
          date: draft.date,
          account_id: draft.to_account_id || null,
          affects_balance: false,
          show_in_statement: true,
          payment_method: 'transfer',
          is_paid: true,
          transfer_group_id: transferGroupId
        }
      ]

      const transferRes = await safeInsert('transactions', transferRows)
      if (transferRes.error) {
        return dialog.alert(transferRes.error.message, { title: 'Transferência não realizada' })
      }
      setModal(null)
      loadData()
      return
    }

    const isCreditPurchase = draft.type === 'expense' && draft.payment_method === 'credit'
    const isExplicitTransfer = draft.category === 'Transferencia'
    const isCaixinhaCategory = draft.category === 'Caixinha'
    const affectsBalance = isCreditPurchase
      ? true
      : isExplicitTransfer
      ? false
      : isCaixinhaCategory
      ? draft.affects_balance !== false
      : true
    const resolvedPaymentMethod =
      !isExplicitTransfer && draft.payment_method === 'transfer'
        ? 'other'
        : draft.payment_method || null
    const isPaidVal = draft.is_paid !== false

    const payload = {
      type: draft.type,
      description: draft.description,
      amount: draft.amount,
      category: draft.category,
      date: draft.date,
      affects_balance: affectsBalance,
      show_in_statement: draft.show_in_statement !== false,
      payment_method: resolvedPaymentMethod,
      invoice_month: isCreditPurchase ? (draft.invoice_month || draft.date.slice(0, 7)) : null,
      is_paid: isPaidVal,
      ...(draft.id && draft.is_invoice_payment && !isExplicitTransfer
        ? { is_invoice_payment: false }
        : {})
    }

    if (advancedReady) {
      payload.account_id = draft.account_id || null
    }

    let result

    // 1. Existing manual transaction being changed to installments
    // Nunca gera novas parcelas ao editar lançamentos sincronizados via Open Finance ou já parcelados
    if (
      draft.id &&
      draft.installment &&
      !draft.installment_group_id &&
      draft.external_source !== 'pluggy' &&
      !(Number(draft.installment_number) > 0 && Number(draft.installment_total) > 1) &&
      Number(draft.installments) > 1
    ) {
      const startMonth = draft.start_month || draft.date.slice(0, 7)
      const day = Number(draft.date.slice(-2))
      const groupId = crypto.randomUUID()
      const installmentData = {
        installment_group_id: groupId,
        installment_number: 1,
        installment_total: Number(draft.installments),
        date: dateInMonth(startMonth, day),
        invoice_month: isCreditPurchase ? (draft.invoice_month || startMonth) : null
      }

      result = await safeUpdate('transactions', { ...payload, ...installmentData }, 'id', draft.id)

      if (!result.error) {
        const futureRows = Array.from(
          { length: Number(draft.installments) - 1 },
          (_, idx) => ({
            ...payload,
            user_id: session.user.id,
            date: dateInMonth(changeMonth(startMonth, idx + 1), day),
            invoice_month: isCreditPurchase ? changeMonth(draft.invoice_month || startMonth, idx + 1) : null,
            installment_group_id: groupId,
            installment_number: idx + 2,
            installment_total: Number(draft.installments)
          })
        )
        result = await safeInsert('transactions', futureRows)
      }
    }
    // 2. Existing edit (single or all installments in group)
    else if (draft.id) {
      if (
        draft.external_source !== 'pluggy' &&
        isCreditPurchase &&
        payload.invoice_month &&
        payload.invoice_month !== payload.date.slice(0, 7)
      ) {
        payload.date = dateInMonth(payload.invoice_month, Number(draft.date.slice(-2)))
      }
      result = await safeUpdate('transactions', payload, 'id', draft.id)

      // Se o usuário escolheu atualizar todas as parcelas da compra
      if (!result.error && draft.installment_group_id && draft.installment_scope === 'all') {
        const sharedFields = {
          description: draft.description,
          amount: draft.amount,
          category: draft.category,
          account_id: draft.account_id || null,
          payment_method: draft.payment_method || null
        }
        await safeUpdate('transactions', sharedFields, 'installment_group_id', draft.installment_group_id)
      }
    }
    // 3. New transaction with installments
    else if (advancedReady && Number(draft.installments) > 1 && draft.installment) {
      const startMonth = draft.start_month || draft.date.slice(0, 7)
      const day = Number(draft.date.slice(-2))
      const groupId = crypto.randomUUID()
      const rows = Array.from({ length: Number(draft.installments) }, (_, idx) => ({
        ...payload,
        user_id: session.user.id,
        date: dateInMonth(changeMonth(startMonth, idx), day),
        invoice_month: isCreditPurchase ? changeMonth(draft.invoice_month || startMonth, idx) : null,
        installment_group_id: groupId,
        installment_number: idx + 1,
        installment_total: Number(draft.installments)
      }))
      result = await safeInsert('transactions', rows)
    }
    // 4. Regular new transaction
    else {
      // Somente para compras no cartão de crédito com fatura no mês seguinte
      if (isCreditPurchase && payload.invoice_month && payload.invoice_month !== payload.date.slice(0, 7)) {
        payload.date = dateInMonth(payload.invoice_month, Number(draft.date.slice(-2)))
      }
      result = await safeInsert('transactions', { ...payload, user_id: session.user.id })
    }

    // Salva status de pago no cache local também
    if (!result.error) {
      const savedRows = Array.isArray(result.data) ? result.data : result.data ? [result.data] : []
      if (savedRows.length > 0) {
        savedRows.forEach((r) => {
          if (r?.id) savePaidStatusLocal(session.user.id, r.id, isPaidVal)
        })
      } else if (draft.id) {
        savePaidStatusLocal(session.user.id, draft.id, isPaidVal)
      }
      setPaidMap(getSavedPaidStatusMap(session.user.id))
    }

    // Handle recurring series if checked
    if (!result.error && advancedReady && draft.recurring) {
      const recurringPayload = {
        user_id: session.user.id,
        type: draft.type,
        description: draft.description,
        amount: draft.amount,
        category: draft.category,
        account_id: draft.account_id || null,
        day_of_month: Number(draft.date.slice(-2)),
        start_date: draft.date,
        last_generated_month: `${draft.date.slice(0, 7)}-01`,
        active: true
      }

      let existingQuery = supabase
        .from('recurring_transactions')
        .select('id')
        .eq('type', draft.type)
        .eq('description', draft.description)
        .eq('amount', draft.amount)
        .eq('category', draft.category)
        .eq('day_of_month', recurringPayload.day_of_month)
        .limit(1)

      existingQuery = draft.account_id
        ? existingQuery.eq('account_id', draft.account_id)
        : existingQuery.is('account_id', null)

      const { data: existingRecurring, error: recurringLookupError } =
        await existingQuery.maybeSingle()

      if (recurringLookupError) {
        await dialog.alert(
          'O lançamento foi salvo, mas não foi possível verificar a recorrência.',
          { title: 'Atenção na Recorrência' }
        )
      } else {
        const recurringResult = existingRecurring
          ? await supabase
              .from('recurring_transactions')
              .update(recurringPayload)
              .eq('id', existingRecurring.id)
          : await supabase.from('recurring_transactions').insert(recurringPayload)

        if (recurringResult.error) {
          await dialog.alert(
            'O lançamento foi salvo, mas a repetição mensal não pôde ser cadastrada.',
            { title: 'Atenção' }
          )
        } else {
          window.dispatchEvent(new Event('recurring-data-changed'))
        }
      }
    }

    if (result.error) {
      return dialog.alert(result.error.message, { title: 'Lançamento não salvo' })
    }

    setModal(null)
    loadData()
  }

  // Remove transaction handler (suporta exclusão de parcela única ou de todas as parcelas)
  const removeTransaction = async (item) => {
    // Caso seja compra parcelada, pergunta se deseja excluir apenas esta parcela ou todas
    if (item.installment_group_id) {
      const choice = await dialog.confirm(
        `O lançamento “${item.description}” faz parte de um parcelamento (${item.installment_number}/${item.installment_total}). Você deseja excluir todas as parcelas desta compra ou apenas esta parcela do mês?`,
        {
          title: 'Excluir compra parcelada?',
          confirmLabel: `Excluir todas (${item.installment_total}x)`,
          secondaryLabel: 'Só esta parcela',
          secondaryValue: 'single',
          cancelLabel: 'Cancelar'
        }
      )

      if (!choice) return

      const deleteQuery =
        choice === 'single'
          ? supabase.from('transactions').delete().eq('id', item.id)
          : supabase
              .from('transactions')
              .delete()
              .eq('installment_group_id', item.installment_group_id)

      const { error } = await deleteQuery
      if (error) {
        return dialog.alert(error.message, { title: 'Lançamento não excluído' })
      }

      if (modal?.id === item.id) {
        setModal(null)
      }
      loadData()
      return
    }

    let recurringQuery = supabase
      .from('recurring_transactions')
      .select('id')
      .eq('type', item.type)
      .eq('description', item.description)
      .eq('amount', item.amount)
      .eq('category', item.category)
      .eq('day_of_month', Number(item.date.slice(-2)))

    recurringQuery = item.account_id
      ? recurringQuery.eq('account_id', item.account_id)
      : recurringQuery.is('account_id', null)

    const { data: recurringMatches, error: recurringLookupError } =
      await recurringQuery

    if (recurringLookupError) {
      return dialog.alert(
        'Não foi possível verificar a recorrência deste lançamento.',
        { title: 'Erro de exclusão' }
      )
    }

    const removesSeries = Boolean(recurringMatches?.length)
    const message = removesSeries
      ? 'Esta movimentação e sua repetição mensal serão excluídas. Os lançamentos de outros meses serão mantidos no histórico.'
      : `O lançamento “${item.description}” será excluído permanentemente.`

    const confirmed = await dialog.confirm(message, {
      title: removesSeries
        ? 'Excluir lançamento e recorrência?'
        : 'Excluir lançamento?',
      confirmLabel: 'Sim, excluir'
    })

    if (!confirmed) return

    if (removesSeries) {
      const { error: recurringError } = await supabase
        .from('recurring_transactions')
        .delete()
        .in('id', recurringMatches.map((m) => m.id))

      if (recurringError) {
        return dialog.alert(recurringError.message, {
          title: 'Recorrência não excluída'
        })
      }
    }

    const { error } = await supabase.from('transactions').delete().eq('id', item.id)
    if (error) {
      return dialog.alert(error.message, { title: 'Lançamento não excluído' })
    }

    if (modal?.id === item.id) {
      setModal(null)
    }

    if (removesSeries) {
      window.dispatchEvent(new Event('recurring-data-changed'))
    }
    loadData()
  }

  // Alternar status Pago / Pendente em 1 clique na lista
  const handleTogglePaid = async (item) => {
    if (!session?.user?.id || !item?.id) return
    const currentPaid = resolveIsPaid(item, paidMap)
    const nextPaid = !currentPaid
    savePaidStatusLocal(session.user.id, item.id, nextPaid)
    setPaidMap(getSavedPaidStatusMap(session.user.id))
    setEntries((prev) =>
      prev.map((e) => (e.id === item.id ? { ...e, is_paid: nextPaid } : e))
    )
    await safeUpdate('transactions', { is_paid: nextPaid }, 'id', item.id)
  }

  // Ações em lote (Multi-seleção no Extrato)
  const handleBulkDelete = async (ids) => {
    if (!ids?.length) return
    const confirmed = await dialog.confirm(
      `Você selecionou ${ids.length} lançamento(s) para exclusão permanente. Deseja continuar?`,
      {
        title: `Excluir ${ids.length} lançamento(s)?`,
        confirmLabel: 'Sim, excluir selecionados'
      }
    )
    if (!confirmed) return
    const { error } = await supabase.from('transactions').delete().in('id', ids)
    if (error) {
      return dialog.alert(error.message, { title: 'Erro ao excluir em lote' })
    }
    loadData()
  }

  const handleBulkTogglePaid = async (ids, isPaid) => {
    if (!ids?.length || !session?.user?.id) return
    ids.forEach((id) => savePaidStatusLocal(session.user.id, id, isPaid))
    setPaidMap(getSavedPaidStatusMap(session.user.id))
    setEntries((prev) =>
      prev.map((e) => (ids.includes(e.id) ? { ...e, is_paid: isPaid } : e))
    )
    await supabase
      .from('transactions')
      .update({ is_paid: isPaid })
      .in('id', ids)
      .then(() => {})
      .catch(() => {})
  }

  const handleBulkChangeCategory = async (ids, newCategory) => {
    if (!ids?.length || !newCategory) return
    const { error } = await supabase
      .from('transactions')
      .update({ category: newCategory })
      .in('id', ids)
    if (error) {
      return dialog.alert(error.message, { title: 'Erro ao alterar categoria' })
    }
    loadData()
  }

  const handleFilterByAccount = (accountId) => {
    setExternalTxFilter({ accountId, category: 'ALL', ts: Date.now() })
    setActiveTab('transactions')
  }

  const handleFilterByCategory = (categoryName) => {
    setExternalTxFilter({ accountId: 'ALL', category: categoryName, ts: Date.now() })
    setActiveTab('transactions')
  }

  // Excluir todos os lançamentos exibidos no mês atual (respeitando invoice_month)
  const removeAllMonthTransactions = async () => {
    if (!session?.user?.id || !entries.length) return
    const ids = entries.map((e) => e.id).filter(Boolean)
    if (!ids.length) return
    try {
      const CHUNK_SIZE = 200
      for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
        const { error } = await supabase
          .from('transactions')
          .delete()
          .in('id', ids.slice(i, i + CHUNK_SIZE))

        if (error) {
          await dialog.alert(error.message, { title: 'Erro ao excluir lançamentos' })
          return
        }
      }

      setModal(null)
      window.dispatchEvent(new Event('finance-data-changed'))
      await loadData()
    } catch (err) {
      console.error('Erro ao excluir lançamentos do mês:', err)
      await dialog.alert('Ocorreu um erro ao excluir os lançamentos.', { title: 'Erro' })
    }
  }

  // Save budgets handler
  const saveBudgets = async (draft) => {
    const rows = Object.entries(draft)
      .filter(([, amount]) => Number(amount) > 0)
      .map(([category, amount]) => ({
        user_id: session.user.id,
        month: `${month}-01`,
        category,
        amount: Number(amount)
      }))

    if (rows.length) {
      const { error } = await supabase
        .from('budgets')
        .upsert(rows, { onConflict: 'user_id,month,category' })
      if (error) {
        await dialog.alert(error.message, { title: 'Orçamentos não salvos' })
        return false
      }
    }

    const activeCategories = new Set(rows.map((r) => r.category))
    const removedIds = budgets
      .filter((b) => !activeCategories.has(b.category))
      .map((b) => b.id)

    if (removedIds.length) {
      const { error } = await supabase.from('budgets').delete().in('id', removedIds)
      if (error) {
        await dialog.alert(error.message, { title: 'Erro ao atualizar orçamentos' })
        return false
      }
    }

    await loadData()
    return true
  }

  const displayName = userName?.trim() || session.user.user_metadata?.full_name || session.user.user_metadata?.name || session.user.email?.split('@')[0] || 'você'
  const userFirstName = displayName.split(' ')[0]

  return (
    <div className="app-shell-modern">
      {/* Topbar Header */}
      <Header
        email={session.user.email}
        userName={displayName}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onNewTransaction={() => setModal({})}
        onOpenSettings={() => setSettingsModalOpen(true)}
        onOpenFinance={() => setOpenFinanceModalOpen(true)}
        onOpenPrivacy={() => setPrivacyModalOpen(true)}
        onOpenCustomization={() => setCustomizationModalOpen(true)}
        unreadNewsCount={unreadNewsCount}
        onOpenNewsPopup={() => setNewsPopupOpen(true)}
        onOpenNewsHistory={() => setNewsHistoryOpen(true)}
        onSignOut={onSignOut}
      />

      {/* Main Content Body */}
      <main className="app-main-content">
        {/* If Guide Tab */}
        {activeTab === 'guide' ? (
          <UsageGuide
            onGoToDashboard={() => setActiveTab('dashboard')}
            onNavigateTab={setActiveTab}
            onOpenSettings={() => setSettingsModalOpen(true)}
            onOpenCustomization={() => setCustomizationModalOpen(true)}
            onOpenPrivacy={() => setPrivacyModalOpen(true)}
            onOpenNews={() => setNewsHistoryOpen(true)}
            onNewTransaction={() => setModal({})}
          />
        ) : (
          <>
            {/* Top Period Selector Bar */}
            <section className="dashboard-control-hero">
              <div className="hero-text-block">
                <span className="hero-eyebrow">
                  {activeTab === 'planning'
                    ? 'Planejamento Financeiro'
                    : activeTab === 'transactions'
                    ? 'Extrato Detalhado'
                    : 'Painel Financeiro'}
                </span>
                <h1 className="hero-heading">
                  {activeTab === 'planning' ? (
                    'Contas, Caixinhas e Orçamentos'
                  ) : activeTab === 'transactions' ? (
                    'Extrato de Transações'
                  ) : (
                    <>
                      {greeting()},{' '}
                      <span
                        className="user-highlight clickable-user-name"
                        onClick={() => setPrivacyModalOpen(true)}
                        role="button"
                        tabIndex={0}
                        title="Clique para ver a Política de Privacidade e Termos de Uso"
                      >
                        {userFirstName}
                      </span>
                    </>
                  )}
                </h1>
                <p className="hero-subtext">
                  {activeTab === 'planning'
                    ? 'Defina limites de gastos, acompanhe metas de economia e organize suas contas fixas.'
                    : activeTab === 'transactions'
                    ? customRange
                      ? `Exibindo movimentações no período personalizado de ${formatCustomRangeLabel(customRange.from, customRange.to)}.`
                      : 'Consulte, filtre e gerencie todas as suas movimentações financeiras do mês.'
                    : customRange
                    ? `Resumo das suas receitas, despesas e contas de ${formatCustomRangeLabel(customRange.from, customRange.to)}.`
                    : 'Resumo das suas receitas, despesas e metas em tempo real.'}
                </p>
              </div>

              {/* Filtro de banco/conta (Visão Geral) + Seletor de mês / período personalizado */}
              <div className="hero-actions-block">
                {activeTab === 'dashboard' && accounts.length > 0 && (
                  <AccountFilterPicker
                    accounts={accounts}
                    value={dashboardAccountId}
                    onChange={setDashboardAccountId}
                  />
                )}
                <MonthPicker
                  month={month}
                  onChange={handleSelectMonth}
                  customRange={customRange}
                  onCustomRangeChange={handleCustomRangeChange}
                />
              </div>
            </section>

            {/* Error Banner */}
            {loadError && (
              <div className="alert-banner-error" role="alert">
                <AlertCircle size={18} />
                <span>{loadError}</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={loadData}
                >
                  Tentar novamente
                </button>
              </div>
            )}

            {/* TAB 1: VISÃO GERAL */}
            {activeTab === 'dashboard' && (
              <div className="tab-dashboard-layout">
                {/* Metric Cards KPI */}
                <MetricCards
                  incomes={incomes}
                  expenses={expenses}
                  previousIncomes={previousIncomes}
                  previousExpenses={previousExpenses}
                  customRange={customRange}
                />

                {/* Financial Health / Pulse */}
                <FinancialPulse
                  month={month}
                  customRange={customRange}
                  incomes={incomes}
                  expenses={expenses}
                  previousExpenses={previousExpenses}
                  budgets={budgets}
                  expensesByCategory={expensesByCategory}
                />

                {/* Hub de Faturas de Cartão, Saldos por Conta, Patrimônio e Resumo Anual */}
                <FinancialAccountsHub
                  userId={session?.user?.id}
                  month={month}
                  customRange={customRange}
                  accounts={dashboardAccounts}
                  entries={dashboardEntries}
                  allEntries={dashboardAllEntries}
                  onFilterAccount={handleFilterByAccount}
                  onNavigatePlanning={(subTab) => {
                    setActiveTab('planning')
                    setPlanningSubTab(subTab || 'accounts')
                  }}
                  onNewTransfer={() => setModal({ type: 'transfer' })}
                  onOpenFinance={() => setOpenFinanceModalOpen(true)}
                />

                {/* Charts Grid */}
                <section className="dashboard-analytics-grid">
                  <FlowChart
                    entries={dashboardAllEntries}
                    month={month}
                    customRange={customRange}
                    onSelectMonth={handleSelectMonth}
                    onResetMonth={() => handleSelectMonth(getMonthKey(new Date()))}
                  />
                  <CategoryBreakdown
                    grouped={groupedCategories}
                    budgets={budgets}
                    customRange={customRange}
                    onSelectCategory={handleFilterByCategory}
                  />
                </section>

                {/* Quick Transactions Preview */}
                <section className="dashboard-recent-grid">
                  <TransactionList
                    entries={dashboardEntries}
                    accounts={accounts}
                    loading={loading}
                    onEdit={setModal}
                    onRemove={removeTransaction}
                    onRemoveAllMonth={removeAllMonthTransactions}
                    onAddNew={() => setModal({})}
                    onDuplicate={(dup) => setModal({ ...dup, _isDuplicate: true })}
                    onTogglePaid={handleTogglePaid}
                    paidMap={paidMap}
                    compact={true}
                    limit={6}
                    onViewAll={() =>
                      dashboardAccountId !== 'all'
                        ? handleFilterByAccount(dashboardAccountId)
                        : setActiveTab('transactions')
                    }
                    month={month}
                    customRange={customRange}
                  />
                </section>
              </div>
            )}

            {/* TAB 2: TRANSAÇÕES / EXTRATO COMPLETO */}
            {activeTab === 'transactions' && (
              <section className="view-section-full">
                <TransactionList
                  entries={entries}
                  accounts={accounts}
                  loading={loading}
                  onEdit={setModal}
                  onRemove={removeTransaction}
                  onRemoveAllMonth={removeAllMonthTransactions}
                  onAddNew={() => setModal({})}
                  onOpenFinance={() => setOpenFinanceModalOpen(true)}
                  onDuplicate={(dup) => setModal({ ...dup, _isDuplicate: true })}
                  onTogglePaid={handleTogglePaid}
                  onBulkDelete={handleBulkDelete}
                  onBulkTogglePaid={handleBulkTogglePaid}
                  onBulkChangeCategory={handleBulkChangeCategory}
                  paidMap={paidMap}
                  externalFilter={externalTxFilter}
                  onClearExternalFilter={() => setExternalTxFilter(null)}
                  compact={false}
                  month={month}
                  customRange={customRange}
                />
              </section>
            )}

            {/* TAB 3: PLANEJAMENTO (MELHORADA COM SUB-NAVEGAÇÃO LIMPA) */}
            {activeTab === 'planning' && (
              <section className="planning-view-wrapper">
                {/* Sub tabs for clean planning navigation */}
                <div className="planning-subnav-bar">
                  <button
                    type="button"
                    className={`planning-subnav-btn ${planningSubTab === 'accounts' ? 'active' : ''}`}
                    onClick={() => setPlanningSubTab('accounts')}
                  >
                    <CreditCard size={16} />
                    <span>Contas e Recorrências</span>
                  </button>
                  <button
                    type="button"
                    className={`planning-subnav-btn ${planningSubTab === 'savings' ? 'active' : ''}`}
                    onClick={() => setPlanningSubTab('savings')}
                  >
                    <PiggyBank size={16} />
                    <span>Caixinhas de Reserva</span>
                  </button>
                  <button
                    type="button"
                    className={`planning-subnav-btn ${planningSubTab === 'categories' ? 'active' : ''}`}
                    onClick={() => setPlanningSubTab('categories')}
                  >
                    <Bookmark size={16} />
                    <span>Categorias</span>
                  </button>
                  <button
                    type="button"
                    className={`planning-subnav-btn ${planningSubTab === 'budgets' ? 'active' : ''}`}
                    onClick={() => setPlanningSubTab('budgets')}
                  >
                    <Target size={16} />
                    <span>Orçamentos ({budgets.length})</span>
                  </button>
                </div>

                <div className="planning-subtab-content">
                  {visitedPlanningTabs.has('accounts') && (
                    <div style={{ display: planningSubTab === 'accounts' ? 'block' : 'none' }}>
                      <AdvancedPanel
                        month={month}
                        userId={session?.user?.id}
                        initialAccounts={accounts}
                        initialRecurring={recurring}
                      />
                    </div>
                  )}

                  {visitedPlanningTabs.has('savings') && (
                    <div style={{ display: planningSubTab === 'savings' ? 'block' : 'none' }}>
                      <SavingsPanel userId={session?.user?.id} accounts={accounts} />
                    </div>
                  )}

                  {visitedPlanningTabs.has('categories') && (
                    <div style={{ display: planningSubTab === 'categories' ? 'block' : 'none' }}>
                      <CategoryManager />
                    </div>
                  )}

                  {visitedPlanningTabs.has('budgets') && (
                    <div style={{ display: planningSubTab === 'budgets' ? 'block' : 'none' }}>
                      <BudgetPanel
                        month={month}
                        budgets={budgets}
                        expensesByCategory={globalExpensesByCategory}
                        onSave={saveBudgets}
                        ready={budgetReady}
                      />
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* Mobile Navigation & FAB */}
      <MobileNav
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onNewTransaction={() => setModal({})}
      />

      {/* Transaction Modal */}
      {modal && (
        <TransactionModal
          entry={Object.keys(modal).length > 0 ? modal : null}
          accounts={accounts}
          advancedReady={advancedReady}
          month={month}
          paidMap={paidMap}
          onClose={() => setModal(null)}
          onSave={saveTransaction}
          onDelete={removeTransaction}
        />
      )}

      {/* Settings / Profile Modal */}
      {settingsModalOpen && (
        <SettingsModal
          currentName={userName?.trim() || session.user.user_metadata?.name || ''}
          currentEmail={session.user.email}
          userId={session.user.id}
          isGoogleUser={
            session?.user?.app_metadata?.provider === 'google' ||
            session?.user?.app_metadata?.providers?.includes('google') ||
            session?.user?.identities?.some((i) => i.provider === 'google')
          }
          onClose={() => setSettingsModalOpen(false)}
          onOpenPrivacy={() => setPrivacyModalOpen(true)}
          onProfileUpdated={({ name: newN }) => {
            if (newN) {
              setUserName(newN)
            }
          }}
        />
      )}

      {/* Open Finance (Pluggy) Modal */}
      {openFinanceModalOpen && (
        <OpenFinanceModal
          accounts={accounts}
          onClose={() => setOpenFinanceModalOpen(false)}
        />
      )}

      {/* Privacy & Terms Modal */}
      {privacyModalOpen && (
        <PrivacyTermsModal
          userId={session?.user?.id}
          onClose={() => setPrivacyModalOpen(false)}
        />
      )}

      {/* Theme Customization Modal */}
      {customizationModalOpen && (
        <ThemeCustomizationModal
          userId={session?.user?.id}
          onClose={() => setCustomizationModalOpen(false)}
        />
      )}

      {/* Consent & Terms Gate Modal (Bloqueio mandatório até aceitação explícita) */}
      {consentRequired && (
        <ConsentPromptModal
          isUpdatePrompt={isConsentUpdate}
          previousConsent={previousConsent}
          onAccept={handleAcceptConsent}
          onSignOut={onSignOut}
        />
      )}

      {/* News Quick Popup Sheet */}
      {newsPopupOpen && (
        <NewsPopup
          isOpen={true}
          onClose={() => setNewsPopupOpen(false)}
          updates={appUpdates}
          unreadCount={unreadNewsCount}
          onMarkAsRead={handleMarkUpdateAsRead}
          onMarkAllAsRead={handleMarkAllUpdatesAsRead}
          onOpenFullHistory={() => {
            setNewsPopupOpen(false)
            setNewsHistoryOpen(true)
          }}
        />
      )}

      {/* News Full History Modal */}
      {newsHistoryOpen && (
        <NewsHistoryModal
          isOpen={true}
          onClose={() => setNewsHistoryOpen(false)}
          updates={appUpdates}
          unreadCount={unreadNewsCount}
          onMarkAsRead={handleMarkUpdateAsRead}
          onMarkAllAsRead={handleMarkAllUpdatesAsRead}
        />
      )}
    </div>
  )
}

function LoadingScreen() {
  const [theme, setTheme] = useState(() => getSavedTheme())
  const [phase, setPhase] = useState(0)

  useEffect(() => {
    const handleThemeChange = (event) => {
      if (event?.detail) {
        setTheme(event.detail)
      }
    }
    window.addEventListener('app-theme-changed', handleThemeChange)

    const timer1 = setTimeout(() => setPhase(1), 850)
    const timer2 = setTimeout(() => setPhase(2), 1750)

    return () => {
      window.removeEventListener('app-theme-changed', handleThemeChange)
      clearTimeout(timer1)
      clearTimeout(timer2)
    }
  }, [])

  const tips = [
    'Carregando suas preferências...',
    'Sincronizando dados com segurança...',
    'Quase pronto para começar!'
  ]

  const screenStyle = {
    '--screen-dark': theme?.darkElementsColor || 'var(--brand-dark, #0a251f)',
    '--screen-primary': theme?.primaryColor || 'var(--brand-primary, #10382f)',
    '--screen-accent': theme?.accentColor || 'var(--brand-accent, #1f9d6b)',
    '--screen-interactive': theme?.interactiveColor || 'var(--brand-interactive, #164e40)'
  }

  const isCustomOrNonDefault = theme?.name && theme?.id !== 'emerald'

  return (
    <main
      className="loading-screen-modern"
      style={screenStyle}
      role="status"
      aria-live="polite"
    >
      <div className="loading-glow" aria-hidden="true" />
      <div className="loading-top-logo">
        <Logo light />
      </div>
      <div className="loading-center-content">
        <span className="loading-badge-pill">
          <span className="loading-badge-dot" />
          {isCustomOrNonDefault
            ? `SINCRONIZANDO • ${theme.name.toUpperCase()}`
            : 'SINCRONIZANDO'}
        </span>
        <h1>Preparando seu painel...</h1>
        <div className="loading-bar-track" aria-hidden="true">
          <div className="loading-bar-fill" />
        </div>
      </div>
      <span className="loading-tip">
        <span className="loading-spinner-micro" aria-hidden="true" />
        {tips[phase] || tips[0]}
      </span>
    </main>
  )
}

function AppContent() {
  const [session, setSession] = useState(null)
  const [initialLoading, setInitialLoading] = useState(true)
  const [transitioning, setTransitioning] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const timerRef = useRef(null)

  const handleSignOut = async () => {
    setSigningOut(true)
    setTimeout(async () => {
      try {
        await supabase.auth.signOut()
      } catch (err) {
        console.error('Erro ao encerrar sessão:', err)
      } finally {
        setSession(null)
        setSigningOut(false)
      }
    }, 850)
  }

  const beginSession = (next, showTransition = true) => {
    clearTimeout(timerRef.current)
    setSession(next)
    if (!showTransition) return setTransitioning(false)
    if (next?.user?.id) {
      syncUserTheme(next.user.id).catch(() => {})
    }
    setTransitioning(true)
    timerRef.current = setTimeout(() => setTransitioning(false), 2500)
  }

  useEffect(() => {
    if (!configured) {
      setInitialLoading(false)
      return
    }

    const startTime = Date.now()
    const MIN_LOADING_TIME = 2500 // Delay aumentado elegante para exibição completa da animação

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (data?.session) {
          setSession(data.session)
          if (data.session.user?.id) {
            try {
              await syncUserTheme(data.session.user.id)
            } catch (err) {
              console.warn('Erro ao sincronizar tema inicial:', err)
            }
          }
        }
      })
      .catch((err) => {
        console.error('Erro ao carregar sessão inicial:', err)
      })
      .finally(() => {
        const elapsed = Date.now() - startTime
        const remaining = Math.max(0, MIN_LOADING_TIME - elapsed)
        timerRef.current = setTimeout(() => {
          setInitialLoading(false)
        }, remaining)
      })

    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'SIGNED_OUT') {
        beginSession(null, false)
      } else if (event === 'SIGNED_IN' && next) {
        setSession(next)
        if (next.user?.id) {
          syncUserTheme(next.user.id).catch(() => {})
        }
      } else if ((event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') && next) {
        setSession(next)
      }
    })

    return () => {
      clearTimeout(timerRef.current)
      listener.subscription.unsubscribe()
    }
  }, [])

  if (!configured) {
    return (
      <main className="setup-view">
        <Logo />
        <h2>Configure as Chaves do Supabase</h2>
        <p>
          Adicione <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no arquivo <code>.env</code>.
        </p>
      </main>
    )
  }

  if (initialLoading || transitioning) return <LoadingScreen />

  return (
    <>
      {signingOut && <SignOutScreen />}
      {session ? (
        <CategoryProvider userId={session.user.id}>
          <MainDashboard session={session} onSignOut={handleSignOut} />
        </CategoryProvider>
      ) : (
        <Auth onSession={beginSession} />
      )}
    </>
  )
}

export default function App() {
  return (
    <PrivacyProvider>
      <DialogProvider>
        <AppContent />
        <Analytics />
      </DialogProvider>
    </PrivacyProvider>
  )
}

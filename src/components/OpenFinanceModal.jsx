import { useState, useEffect, useCallback } from 'react'
import { PluggyConnect } from 'react-pluggy-connect'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Landmark,
  Link2,
  Loader2,
  PiggyBank,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unplug,
  X
} from 'lucide-react'
import { supabase } from '../supabase'
import { formatMoney } from '../utils/formatters'
import { useAppDialog } from './Dialog'
import { BankLogoBadge } from './ui'
import '../open-finance.css'

const DAY_OPTIONS = [
  { value: 30, label: 'Últimos 30 dias' },
  { value: 60, label: 'Últimos 60 dias' },
  { value: 90, label: 'Últimos 90 dias' },
  { value: 180, label: 'Últimos 6 meses' },
  { value: 365, label: 'Último ano (365 dias)' }
]

const STATUS_LABELS = {
  UPDATED: { label: 'Atualizada', tone: 'ok' },
  CONNECTED: { label: 'Conectada', tone: 'ok' },
  UPDATING: { label: 'Atualizando...', tone: 'warn' },
  WAITING_USER_INPUT: { label: 'Aguardando confirmação', tone: 'warn' },
  LOGIN_ERROR: { label: 'Erro de login', tone: 'error' },
  OUTDATED: { label: 'Requer reconexão', tone: 'error' }
}

async function authorizedFetch(url, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData?.session?.access_token
  if (!token) {
    throw new Error('Sua sessão expirou. Faça login novamente.')
  }

  const headers = {
    ...(options.headers || {}),
    Authorization: `Bearer ${token}`
  }
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }

  const response = await fetch(url, { ...options, headers })
  const text = await response.text()
  let payload = {}
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = { error: text }
    }
  }

  if (!response.ok) {
    const err = new Error(payload?.error || `Falha na requisição (HTTP ${response.status}).`)
    err.code = payload?.code
    err.status = response.status
    throw err
  }

  return payload
}

function formatSyncTimestamp(iso) {
  if (!iso) return 'Ainda não sincronizada'
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function cleanInvestmentName(rawName = '') {
  let text = String(rawName || 'Investimento').replace(/\s+/g, ' ').trim()
  // Remove sufixos societários longos que repetem em lotes de CDB/RDB (ex.: Nubank)
  text = text
    .replace(/\s*-\s*SOCIEDADE DE CR[EÉ]DITO,\s*FINANCIAMENTO E INVESTIMENTO/gi, '')
    .replace(/\s*-\s*INSTITUI[CÇ][AÃ]O DE PAGAMENTO/gi, '')
    .replace(/\s*-\s*BANCO M[UÚ]LTIPLO/gi, '')
    .replace(/\bS\.?\s*A\.?\b/gi, '')
    .replace(/\s+-\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return text || 'Investimento'
}

function consolidateInvestments(rawList = []) {
  const active = (Array.isArray(rawList) ? rawList : []).filter((inv) => Number(inv?.balance) > 0.005)
  const grouped = new Map()

  for (const inv of active) {
    const cleanName = cleanInvestmentName(inv.name)
    const key = cleanName.toLowerCase()
    const amount = Number(inv.balance) || 0
    if (!grouped.has(key)) {
      grouped.set(key, {
        id: inv.id || key,
        name: cleanName,
        type: inv.type || '',
        balance: amount,
        count: 1
      })
    } else {
      const entry = grouped.get(key)
      entry.balance = Number((entry.balance + amount).toFixed(2))
      entry.count += 1
    }
  }

  return Array.from(grouped.values()).sort((a, b) => b.balance - a.balance)
}

export function OpenFinanceConnect({
  updateItem = '',
  includeSandbox = false,
  onSuccess,
  onError,
  onClose
}) {
  const [connectToken, setConnectToken] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    const loadToken = async () => {
      try {
        const endpoint = updateItem
          ? `/api/connect-token?itemId=${encodeURIComponent(updateItem)}`
          : '/api/connect-token'
        const data = await authorizedFetch(endpoint)
        if (!active) return
        if (!data?.accessToken) {
          throw new Error('Não foi possível obter o token do Pluggy Connect.')
        }
        setConnectToken(data.accessToken)
      } catch (err) {
        if (!active) return
        onError?.(err)
      } finally {
        if (active) setLoading(false)
      }
    }
    loadToken()
    return () => {
      active = false
    }
  }, [updateItem, onError])

  if (loading) {
    return (
      <div className="of-widget-loading" role="status" aria-live="polite">
        <div className="of-widget-loading-card">
          <Loader2 size={24} className="of-spin" />
          <span>Abrindo conexão segura da Pluggy...</span>
        </div>
      </div>
    )
  }

  if (!connectToken) return null

  return (
    <PluggyConnect
      connectToken={connectToken}
      includeSandbox={includeSandbox}
      updateItem={updateItem || undefined}
      language="pt"
      countries={['BR']}
      onSuccess={onSuccess}
      onError={onError}
      onLoadError={onError}
      onClose={onClose}
    />
  )
}

export function OpenFinanceModal({ accounts = [], onClose, onSyncSuccess }) {
  const dialog = useAppDialog()
  const [loading, setLoading] = useState(true)
  const [configured, setConfigured] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [connections, setConnections] = useState([])
  const [days, setDays] = useState(90)
  const [includeSandbox, setIncludeSandbox] = useState(false)
  const [skipProbableDuplicates, setSkipProbableDuplicates] = useState(true)

  const [widgetOpen, setWidgetOpen] = useState(false)
  const [updatingItemId, setUpdatingItemId] = useState('')
  const [syncingItemId, setSyncingItemId] = useState('')
  const [deletingItemId, setDeletingItemId] = useState('')

  const [mappingItemId, setMappingItemId] = useState('')
  const [mappingLoading, setMappingLoading] = useState(false)
  const [remoteAccountsByItem, setRemoteAccountsByItem] = useState({})
  const [mappingDrafts, setMappingDrafts] = useState({})

  const [showManualInput, setShowManualInput] = useState(false)
  const [manualItemId, setManualItemId] = useState('')
  const [tipExpanded, setTipExpanded] = useState(false)
  const [expandedInvMap, setExpandedInvMap] = useState({})

  const [errorMessage, setErrorMessage] = useState('')
  const [lastResult, setLastResult] = useState(null)

  const loadConnections = useCallback(async () => {
    setLoading(true)
    setErrorMessage('')
    setForbidden(false)
    try {
      const data = await authorizedFetch('/api/pluggy/connections')
      setConfigured(Boolean(data.configured))
      setMigrationRequired(Boolean(data.migrationRequired))
      setConnections(Array.isArray(data.connections) ? data.connections : [])
    } catch (err) {
      if (err.code === 'OPEN_FINANCE_FORBIDDEN' || err.status === 403) {
        setForbidden(true)
        setConnections([])
      }
      setErrorMessage(err.message || 'Não foi possível carregar as conexões Open Finance.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadConnections()
  }, [loadConnections])

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !widgetOpen && !syncingItemId) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [widgetOpen, syncingItemId, onClose])

  const syncItem = useCallback(
    async (itemId, { triggerRefresh = false, reclassifyExisting = false, connectorName = '', accountMapping } = {}) => {
      const cleanId = String(itemId || '').trim()
      if (!cleanId) return

      setSyncingItemId(cleanId)
      setErrorMessage('')
      setLastResult(null)
      try {
        const cleanedMapping = {}
        const sourceMapping = accountMapping || mappingDrafts[cleanId] || {}
        for (const [remoteId, localId] of Object.entries(sourceMapping)) {
          if (localId) cleanedMapping[remoteId] = localId
        }

        const data = await authorizedFetch('/api/pluggy/sync', {
          method: 'POST',
          body: JSON.stringify({
            itemId: cleanId,
            days,
            triggerRefresh,
            reclassifyExisting,
            skipProbableDuplicates,
            accountMapping: Object.keys(cleanedMapping).length > 0 ? cleanedMapping : undefined,
            connectorName: connectorName || undefined
          })
        })

        setLastResult(data)
        setManualItemId('')
        setShowManualInput(false)
        setMappingItemId('')
        await loadConnections()
        window.dispatchEvent(new Event('finance-data-changed'))
        onSyncSuccess?.(data)
      } catch (err) {
        if (err.code === 'MIGRATION_REQUIRED') {
          setMigrationRequired(true)
        } else if (err.code === 'PLUGGY_NOT_CONFIGURED') {
          setConfigured(false)
        }
        setErrorMessage(err.message || 'Falha ao sincronizar transações com a Pluggy.')
      } finally {
        setSyncingItemId('')
      }
    },
    [days, skipProbableDuplicates, mappingDrafts, loadConnections, onSyncSuccess]
  )

  const handleToggleMapping = async (itemId) => {
    if (mappingItemId === itemId) {
      setMappingItemId('')
      return
    }
    setMappingItemId(itemId)
    setErrorMessage('')
    setMappingLoading(true)
    try {
      const data = await authorizedFetch(`/api/pluggy/accounts?itemId=${encodeURIComponent(itemId)}`)
      const remoteList = Array.isArray(data.accounts) ? data.accounts : []
      setRemoteAccountsByItem((prev) => ({ ...prev, [itemId]: remoteList }))
      setMappingDrafts((prev) => ({
        ...prev,
        [itemId]: Object.fromEntries(remoteList.map((a) => [a.id, a.linkedLocalAccountId || '']))
      }))
    } catch (err) {
      setMappingItemId('')
      setErrorMessage(err.message || 'Não foi possível carregar as contas desta conexão.')
    } finally {
      setMappingLoading(false)
    }
  }

  const handleOpenWidget = (itemId = '') => {
    setErrorMessage('')
    setUpdatingItemId(itemId)
    setWidgetOpen(true)
  }

  const handleWidgetSuccess = useCallback(
    async (itemData) => {
      const itemId = itemData?.item?.id
      const connectorName = itemData?.item?.connector?.name || ''
      setWidgetOpen(false)
      setUpdatingItemId('')
      if (!itemId) {
        setErrorMessage('Conexão concluída, mas o identificador (item.id) não foi retornado pela Pluggy.')
        return
      }
      await syncItem(itemId, { triggerRefresh: false, connectorName })
    },
    [syncItem]
  )

  const handleWidgetError = useCallback((err) => {
    setWidgetOpen(false)
    setUpdatingItemId('')
    if (err?.code === 'PLUGGY_NOT_CONFIGURED') setConfigured(false)
    if (err?.code === 'MIGRATION_REQUIRED') setMigrationRequired(true)
    setErrorMessage(err?.message || 'Não foi possível concluir a conexão com o Pluggy Connect.')
  }, [])

  const handleWidgetClose = useCallback(() => {
    setWidgetOpen(false)
    setUpdatingItemId('')
  }, [])

  const handleManualSubmit = async (e) => {
    e.preventDefault()
    if (!manualItemId.trim()) return
    await syncItem(manualItemId.trim(), { triggerRefresh: false })
  }

  const handleReclassify = async (conn) => {
    const confirmed = await dialog.confirm(
      `Reclassificar os lançamentos já importados de "${conn.connector_name}" nos últimos ${days} dias? Isso corrige datas no fuso do Brasil, transferências de terceiros, neutraliza Aplicação/Resgate RDB e reservas internas, limpa o separador "|" nas descrições e recalcula o mês e fechamento da fatura do cartão.`,
      {
        title: 'Reclassificar lançamentos sincronizados?',
        confirmLabel: 'Reclassificar agora'
      }
    )
    if (!confirmed) return
    await syncItem(conn.item_id, {
      triggerRefresh: false,
      reclassifyExisting: true,
      connectorName: conn.connector_name
    })
  }

  const handleDisconnect = async (conn) => {
    const confirmed = await dialog.confirm(
      `Deseja desvincular "${conn.connector_name}"? As contas e transações já importadas permanecerão intactas no seu extrato.`,
      {
        title: 'Desconectar instituição?',
        confirmLabel: 'Desvincular'
      }
    )
    if (!confirmed) return

    setDeletingItemId(conn.item_id)
    setErrorMessage('')
    try {
      await authorizedFetch(`/api/pluggy/connections?itemId=${encodeURIComponent(conn.item_id)}`, {
        method: 'DELETE'
      })
      setConnections((prev) => prev.filter((c) => c.item_id !== conn.item_id))
      if (mappingItemId === conn.item_id) setMappingItemId('')
    } catch (err) {
      setErrorMessage(err.message || 'Erro ao remover a conexão.')
    } finally {
      setDeletingItemId('')
    }
  }

  const isBusy = Boolean(syncingItemId || deletingItemId)
  const canConnect = configured && !forbidden && !migrationRequired && !loading

  return (
    <>
      <div
        className="modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !isBusy && !widgetOpen) onClose()
        }}
      >
        <div className="modal-sheet of-modal-sheet" role="dialog" aria-modal="true" aria-labelledby="of-modal-title">
          <span className="sheet-handle" aria-hidden="true" />
          <header className="modal-head of-modal-head">
            <div className="of-title-group">
              <span className="of-icon-badge">
                <Landmark size={20} />
              </span>
              <div className="of-title-text">
                <h3 id="of-modal-title">Open Finance (Pluggy)</h3>
                <p>Sincronize conta corrente, cartão de crédito e acompanhe investimentos sem duplicar lançamentos.</p>
              </div>
            </div>
            <button
              type="button"
              className="icon-btn-close modal-close-btn"
              onClick={onClose}
              aria-label="Fechar"
              title="Fechar"
              disabled={isBusy}
            >
              <X size={18} />
            </button>
          </header>

          <div className="of-modal-body">
            {/* Dica Meu Pluggy gratuito (recolhível quando já existem conexões) */}
            <div className={`of-tip-card ${connections.length > 0 && !tipExpanded ? 'is-collapsed' : ''}`}>
              <button
                type="button"
                className="of-tip-toggle"
                onClick={() => setTipExpanded((prev) => !prev)}
                aria-expanded={connections.length === 0 || tipExpanded}
              >
                <span className="of-tip-toggle-left">
                  <ShieldCheck size={17} className="of-tip-icon" />
                  <strong>Uso pessoal gratuito com Nubank (Meu Pluggy)</strong>
                </span>
                {connections.length > 0 && (
                  <span className="of-tip-toggle-chevron">
                    <span>{tipExpanded ? 'Ocultar' : 'Como usar'}</span>
                    {tipExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </span>
                )}
              </button>
              {(connections.length === 0 || tipExpanded) && (
                <div className="of-tip-content">
                  <p>
                    Conecte seu Nubank em{' '}
                    <a href="https://meu.pluggy.ai" target="_blank" rel="noreferrer">
                      meu.pluggy.ai
                    </a>
                    , ative o conector <strong>MeuPluggy</strong> em <em>Customization → Connectors</em> no dashboard e selecione{' '}
                    <strong>MeuPluggy</strong> ao clicar em <em>Conectar conta</em> abaixo.
                  </p>
                </div>
              )}
            </div>

            {!loading && !configured && (
              <div className="of-banner of-banner-warn" role="alert">
                <AlertCircle size={18} />
                <div>
                  <strong>Credenciais da Pluggy não configuradas</strong>
                  <p>
                    Adicione <code>PLUGGY_CLIENT_ID</code> e <code>PLUGGY_CLIENT_SECRET</code> no arquivo{' '}
                    <code>.env</code> (local, sem prefixo <code>VITE_</code>) ou nas Environment Variables da Vercel e faça redeploy.
                  </p>
                </div>
              </div>
            )}

            {!loading && migrationRequired && (
              <div className="of-banner of-banner-warn" role="alert">
                <AlertCircle size={18} />
                <div>
                  <strong>Migration pendente no Supabase</strong>
                  <p>
                    Execute os scripts <code>015_pluggy_open_finance.sql</code> e{' '}
                    <code>016_pluggy_balances_and_improvements.sql</code> no SQL Editor do Supabase e clique em recarregar.
                  </p>
                </div>
              </div>
            )}

            {errorMessage && (
              <div className="of-banner of-banner-error" role="alert">
                <AlertCircle size={18} />
                <span>{errorMessage}</span>
              </div>
            )}

            {lastResult?.summary?.balanceMigrationRecommended && (
              <div className="of-banner of-banner-warn" role="status">
                <AlertCircle size={18} />
                <div>
                  <strong>Dica: ative o saldo real e o limite disponível do banco</strong>
                  <p>
                    Execute <code>supabase/migrations/016_pluggy_balances_and_improvements.sql</code> no SQL Editor do Supabase para salvar o saldo real da conta e o limite disponível do cartão a cada sincronização.
                  </p>
                </div>
              </div>
            )}

            {lastResult && (
              <div className="of-banner of-banner-success" role="status">
                <CheckCircle2 size={18} />
                <div className="of-result-content">
                  <strong>
                    Sincronização concluída: {lastResult.summary?.importedCount || 0} novo(s) lançamento(s)
                    {lastResult.summary?.reclassifiedCount > 0
                      ? ` • ${lastResult.summary.reclassifiedCount} reclassificado(s)`
                      : ''}
                  </strong>
                  <p>
                    {lastResult.summary?.skippedCount || 0} ignorado(s)
                    {lastResult.summary?.probableDuplicateCount > 0
                      ? ` (${lastResult.summary.probableDuplicateCount} parecido(s) com manuais/CSV)`
                      : ''}{' '}
                    • período de {lastResult.summary?.dateFrom} até {lastResult.summary?.dateTo}.
                    {lastResult.summary?.itemStatus === 'UPDATING' &&
                      ' O banco ainda está atualizando os dados — sincronize novamente em alguns instantes.'}
                    {lastResult.summary?.isProxyMeuPluggy &&
                      ' No Meu Pluggy, o banco atualiza automaticamente a cada 24h.'}
                  </p>
                  {lastResult.accounts?.length > 0 && (
                    <ul className="of-result-accounts">
                      {lastResult.accounts.map((acc) => (
                        <li key={acc.pluggyAccountId}>
                          <span>
                            {acc.name} {acc.created ? '(nova)' : ''}
                          </span>
                          <span>
                            +{acc.imported} •{' '}
                            {acc.type === 'credit' && acc.availableCreditLimit != null
                              ? `disp. ${formatMoney(acc.availableCreditLimit)}`
                              : `saldo ${formatMoney(acc.balance)}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {lastResult.summary?.investmentsTotal > 0 && (
                    <p className="of-result-investments">
                      <PiggyBank size={14} />
                      <span>
                        Caixinhas / Investimentos:{' '}
                        <strong>{formatMoney(lastResult.summary.investmentsTotal)}</strong>
                        {lastResult.summary?.savingsBoxesSyncedCount > 0 &&
                          ` • ${lastResult.summary.savingsBoxesSyncedCount} sincronizada(s) em Caixinhas de Reserva`}
                      </span>
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Painel unificado de controles de sincronização */}
            <div className="of-toolbar-card">
              <div className="of-controls-row">
                <label className="of-field">
                  <span>Período para buscar</span>
                  <select
                    value={days}
                    onChange={(e) => setDays(Number(e.target.value))}
                    disabled={isBusy}
                  >
                    {DAY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="of-primary-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleOpenWidget('')}
                    disabled={!canConnect || isBusy}
                  >
                    <Link2 size={16} />
                    <span>Conectar conta</span>
                  </button>
                  <button
                    type="button"
                    className={`btn btn-outline ${showManualInput ? 'active' : ''}`}
                    onClick={() => setShowManualInput((prev) => !prev)}
                    disabled={!canConnect || isBusy}
                    title="Vincular diretamente usando o Item ID gerado no dashboard da Pluggy"
                  >
                    <KeyRound size={15} />
                    <span>Usar Item ID</span>
                  </button>
                </div>
              </div>

              {showManualInput && (
                <form className="of-manual-form" onSubmit={handleManualSubmit}>
                  <input
                    type="text"
                    value={manualItemId}
                    onChange={(e) => setManualItemId(e.target.value)}
                    placeholder="Cole aqui o Item ID da Pluggy (ex.: 4f2a...)"
                    disabled={isBusy}
                    required
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={isBusy || !manualItemId.trim()}>
                    {syncingItemId && syncingItemId === manualItemId.trim() ? (
                      <>
                        <Loader2 size={14} className="of-spin" />
                        <span>Sincronizando...</span>
                      </>
                    ) : (
                      <span>Vincular e sincronizar</span>
                    )}
                  </button>
                </form>
              )}

              <div className="of-toggles-group">
                <label className="of-sandbox-toggle">
                  <input
                    type="checkbox"
                    checked={skipProbableDuplicates}
                    onChange={(e) => setSkipProbableDuplicates(e.target.checked)}
                    disabled={isBusy}
                  />
                  <span>Ignorar lançamentos manuais/CSV já cadastrados (mesma data, valor e descrição)</span>
                </label>
                <label className="of-sandbox-toggle">
                  <input
                    type="checkbox"
                    checked={includeSandbox}
                    onChange={(e) => setIncludeSandbox(e.target.checked)}
                    disabled={isBusy}
                  />
                  <span>Incluir conectores Sandbox da Pluggy (para testes)</span>
                </label>
              </div>
            </div>

            {/* Lista de conexões salvas */}
            <section className="of-connections-section">
              <div className="of-section-head">
                <h4>Conexões salvas ({connections.length})</h4>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={loadConnections}
                  disabled={loading || isBusy}
                >
                  <RefreshCw size={13} className={loading ? 'of-spin' : ''} />
                  <span>Recarregar</span>
                </button>
              </div>

              {loading ? (
                <div className="of-empty-state">
                  <Loader2 size={20} className="of-spin" />
                  <span>Verificando conexões...</span>
                </div>
              ) : connections.length === 0 ? (
                <div className="of-empty-state">
                  <Unplug size={22} />
                  <strong>Nenhuma conta conectada ainda</strong>
                  <span>Clique em &ldquo;Conectar conta&rdquo; ou informe um Item ID para iniciar a primeira sincronização.</span>
                </div>
              ) : (
                <div className="of-connection-list">
                  {connections.map((conn) => {
                    const statusInfo = STATUS_LABELS[conn.status] || {
                      label: conn.status || 'Conectada',
                      tone: 'ok'
                    }
                    const isSyncing = syncingItemId === conn.item_id
                    const isDeleting = deletingItemId === conn.item_id
                    const isMappingOpen = mappingItemId === conn.item_id
                    const remoteAccounts = remoteAccountsByItem[conn.item_id] || []
                    const itemDraft = mappingDrafts[conn.item_id] || {}
                    const consolidatedInv = consolidateInvestments(conn.last_sync_summary?.investments || [])
                    const investmentsTotal = Number(conn.last_sync_summary?.investmentsTotal) || 0
                    const hasInvestments = investmentsTotal > 0 || consolidatedInv.length > 0
                    const isInvOpen = Boolean(expandedInvMap[conn.item_id])

                    return (
                      <article key={conn.id || conn.item_id} className="of-connection-card">
                        <div className="of-connection-head">
                          <div className="of-connection-info">
                            <BankLogoBadge
                              accountName={conn.connector_name}
                              size={42}
                            />
                            <div className="of-connection-meta">
                              <div className="of-connection-title-row">
                                <strong>{conn.connector_name}</strong>
                                <span className={`of-status-pill tone-${statusInfo.tone}`}>
                                  {statusInfo.label}
                                </span>
                              </div>
                              <div className="of-connection-meta-lines">
                                <small>Última sync: {formatSyncTimestamp(conn.last_synced_at)}</small>
                                {conn.last_sync_summary && (
                                  <small className="of-sync-stats">
                                    {conn.last_sync_summary.accountsCount || 0} conta(s) • +
                                    {conn.last_sync_summary.importedCount || 0} importada(s)
                                    {conn.last_sync_summary.isProxyMeuPluggy ? ' • auto 24h via Meu Pluggy' : ''}
                                  </small>
                                )}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            className="icon-btn danger of-disconnect-btn"
                            onClick={() => handleDisconnect(conn)}
                            disabled={isBusy}
                            title="Desvincular conexão (mantém transações já importadas)"
                            aria-label={`Desvincular ${conn.connector_name}`}
                          >
                            {isDeleting ? <Loader2 size={15} className="of-spin" /> : <Trash2 size={15} />}
                          </button>
                        </div>

                        <div className="of-connection-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm of-sync-btn"
                            onClick={() => syncItem(conn.item_id, { triggerRefresh: true, connectorName: conn.connector_name })}
                            disabled={isBusy || !canConnect}
                          >
                            <RefreshCw size={14} className={isSyncing ? 'of-spin' : ''} />
                            <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar'}</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => handleReclassify(conn)}
                            disabled={isBusy || !canConnect}
                            title="Atualiza datas, categoria, neutralidade (RDB/transferências) e fatura dos lançamentos já importados"
                          >
                            <Sparkles size={13} />
                            <span>Reclassificar</span>
                          </button>
                          <button
                            type="button"
                            className={`btn btn-outline btn-sm ${isMappingOpen ? 'active' : ''}`}
                            onClick={() => handleToggleMapping(conn.item_id)}
                            disabled={isBusy || !canConnect}
                            title="Escolher para qual conta ou cartão do Saldo Claro os lançamentos vão"
                          >
                            <SlidersHorizontal size={13} />
                            <span>Contas</span>
                            {isMappingOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={() => handleOpenWidget(conn.item_id)}
                            disabled={isBusy || !canConnect}
                            title="Renovar consentimento ou atualizar credenciais no widget"
                          >
                            Reconectar
                          </button>
                        </div>

                        {hasInvestments && (
                          <div className="of-investments-box">
                            <button
                              type="button"
                              className="of-investments-head"
                              onClick={() =>
                                setExpandedInvMap((prev) => ({
                                  ...prev,
                                  [conn.item_id]: !prev[conn.item_id]
                                }))
                              }
                              aria-expanded={isInvOpen}
                            >
                              <span className="of-investments-title">
                                <PiggyBank size={14} />
                                <span>Investimentos / Caixinhas</span>
                                {consolidatedInv.length > 0 && (
                                  <span className="of-inv-count-pill">
                                    {consolidatedInv.length} {consolidatedInv.length === 1 ? 'ativo' : 'ativos'}
                                  </span>
                                )}
                              </span>
                              <span className="of-investments-right">
                                <strong>{formatMoney(investmentsTotal)}</strong>
                                {consolidatedInv.length > 0 && (
                                  isInvOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                                )}
                              </span>
                            </button>

                            {isInvOpen && consolidatedInv.length > 0 && (
                              <ul className="of-investments-list">
                                {consolidatedInv.slice(0, 8).map((inv) => (
                                  <li key={inv.id || inv.name}>
                                    <span className="of-inv-name" title={inv.name}>
                                      {inv.name}
                                      {inv.count > 1 && (
                                        <em className="of-inv-lots"> ({inv.count} aplicações)</em>
                                      )}
                                    </span>
                                    <strong className="of-inv-val">{formatMoney(inv.balance)}</strong>
                                  </li>
                                ))}
                                <li className="of-inv-sync-note">
                                  <span>Sincronizado automaticamente com Caixinhas de Reserva</span>
                                </li>
                              </ul>
                            )}
                          </div>
                        )}

                        {isMappingOpen && (
                          <div className="of-mapping-panel">
                            {mappingLoading ? (
                              <div className="of-mapping-loading">
                                <Loader2 size={15} className="of-spin" />
                                <span>Carregando contas da Pluggy...</span>
                              </div>
                            ) : remoteAccounts.length === 0 ? (
                              <small>Nenhuma conta bancária ou cartão retornado para esta conexão.</small>
                            ) : (
                              <>
                                <small className="of-mapping-hint">
                                  Escolha uma conta/cartão já cadastrado para evitar duplicar, ou deixe em &ldquo;Criar automaticamente&rdquo;.
                                  No Open Finance Brasil, compras no cartão de débito vêm integradas na Conta Corrente do banco.
                                </small>
                                <div className="of-mapping-list">
                                  {remoteAccounts.map((remote) => {
                                    const compatibleAccounts = accounts.filter((a) =>
                                      remote.type === 'credit'
                                        ? a.kind === 'card' && a.card_type !== 'debit'
                                        : remote.type === 'debit'
                                        ? a.kind === 'card' && a.card_type === 'debit'
                                        : a.kind !== 'card' || a.card_type === 'debit'
                                    )
                                    const typeCaption =
                                      remote.subtypeLabel ||
                                      (remote.type === 'credit'
                                        ? 'Cartão de crédito'
                                        : remote.type === 'debit'
                                        ? 'Cartão de débito'
                                        : 'Conta bancária')
                                    return (
                                      <label key={remote.id} className="of-mapping-row">
                                        <span className="of-mapping-source">
                                          <strong>
                                            {remote.name}
                                            {remote.last4 ? ` (••${remote.last4})` : ''}
                                          </strong>
                                          <small>
                                            {typeCaption} • {formatMoney(remote.balance)}
                                          </small>
                                        </span>
                                        <select
                                          value={itemDraft[remote.id] || ''}
                                          onChange={(e) =>
                                            setMappingDrafts((prev) => ({
                                              ...prev,
                                              [conn.item_id]: {
                                                ...(prev[conn.item_id] || {}),
                                                [remote.id]: e.target.value
                                              }
                                            }))
                                          }
                                          disabled={isBusy}
                                        >
                                          <option value="">Criar automaticamente</option>
                                          {compatibleAccounts.map((local) => (
                                            <option key={local.id} value={local.id}>
                                              {local.name}
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                    )
                                  })}
                                </div>
                                <div className="of-mapping-footer">
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-xs"
                                    disabled={isBusy}
                                    onClick={() =>
                                      syncItem(conn.item_id, {
                                        triggerRefresh: false,
                                        connectorName: conn.connector_name,
                                        accountMapping: itemDraft
                                      })
                                    }
                                  >
                                    Salvar vínculo e sincronizar
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </section>

            <p className="of-footnote">
              Pagamentos de fatura são marcados como transferência neutra para evitar dupla contagem com as compras do cartão.
              Compras no débito do banco entram na Conta Corrente e aparecem junto com o cartão de crédito ao filtrar pelo banco completo.
              Se você editar a categoria de um lançamento sincronizado, novas sincronizações preservam sua alteração.
            </p>
          </div>
        </div>
      </div>

      {widgetOpen && (
        <OpenFinanceConnect
          updateItem={updatingItemId}
          includeSandbox={includeSandbox}
          onSuccess={handleWidgetSuccess}
          onError={handleWidgetError}
          onClose={handleWidgetClose}
        />
      )}
    </>
  )
}

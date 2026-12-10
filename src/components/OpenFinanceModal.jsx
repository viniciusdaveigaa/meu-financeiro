import { useState, useEffect, useCallback } from 'react'
import { PluggyConnect } from 'react-pluggy-connect'
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Landmark,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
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

function resolveConnectorLogoId(name = '') {
  const n = String(name || '').toLowerCase()
  if (n.includes('nu')) return 'nubank'
  if (n.includes('ita')) return 'itau'
  if (n.includes('bradesco')) return 'bradesco'
  if (n.includes('inter')) return 'inter'
  if (n.includes('brasil') || n === 'bb') return 'banco-do-brasil'
  if (n.includes('santander')) return 'santander'
  if (n.includes('caixa')) return 'caixa'
  if (n.includes('c6')) return 'c6-bank'
  if (n.includes('btg')) return 'btg-pactual'
  if (n.includes('mercado')) return 'mercado-pago'
  if (n.includes('picpay')) return 'picpay'
  if (n.includes('xp')) return 'xp'
  return ''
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

export function OpenFinanceModal({ onClose, onSyncSuccess }) {
  const dialog = useAppDialog()
  const [loading, setLoading] = useState(true)
  const [configured, setConfigured] = useState(true)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [connections, setConnections] = useState([])
  const [days, setDays] = useState(90)
  const [includeSandbox, setIncludeSandbox] = useState(false)

  const [widgetOpen, setWidgetOpen] = useState(false)
  const [updatingItemId, setUpdatingItemId] = useState('')
  const [syncingItemId, setSyncingItemId] = useState('')
  const [deletingItemId, setDeletingItemId] = useState('')

  const [showManualInput, setShowManualInput] = useState(false)
  const [manualItemId, setManualItemId] = useState('')

  const [errorMessage, setErrorMessage] = useState('')
  const [lastResult, setLastResult] = useState(null)

  const loadConnections = useCallback(async () => {
    setLoading(true)
    setErrorMessage('')
    try {
      const data = await authorizedFetch('/api/pluggy/connections')
      setConfigured(Boolean(data.configured))
      setMigrationRequired(Boolean(data.migrationRequired))
      setConnections(Array.isArray(data.connections) ? data.connections : [])
    } catch (err) {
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
    async (itemId, { triggerRefresh = false, connectorName = '' } = {}) => {
      const cleanId = String(itemId || '').trim()
      if (!cleanId) return

      setSyncingItemId(cleanId)
      setErrorMessage('')
      setLastResult(null)
      try {
        const data = await authorizedFetch('/api/pluggy/sync', {
          method: 'POST',
          body: JSON.stringify({
            itemId: cleanId,
            days,
            triggerRefresh,
            connectorName: connectorName || undefined
          })
        })

        setLastResult(data)
        setManualItemId('')
        setShowManualInput(false)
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
    [days, loadConnections, onSyncSuccess]
  )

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
    } catch (err) {
      setErrorMessage(err.message || 'Erro ao remover a conexão.')
    } finally {
      setDeletingItemId('')
    }
  }

  const isBusy = Boolean(syncingItemId || deletingItemId)
  const canConnect = configured && !migrationRequired && !loading

  return (
    <>
      <div
        className="modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && !isBusy && !widgetOpen) onClose()
        }}
      >
        <div className="modal-sheet of-modal-sheet" role="dialog" aria-modal="true" aria-labelledby="of-modal-title">
          <header className="modal-head">
            <div className="of-title-group">
              <span className="of-icon-badge">
                <Landmark size={20} />
              </span>
              <div>
                <h3 id="of-modal-title">Open Finance (Pluggy)</h3>
                <p>Sincronize conta corrente e cartão de crédito automaticamente sem duplicar lançamentos.</p>
              </div>
            </div>
            <button
              type="button"
              className="icon-btn-close"
              onClick={onClose}
              aria-label="Fechar"
              disabled={isBusy}
            >
              <X size={18} />
            </button>
          </header>

          <div className="of-modal-body">
            {/* Dica Meu Pluggy gratuito */}
            <div className="of-tip-card">
              <ShieldCheck size={18} className="of-tip-icon" />
              <div className="of-tip-content">
                <strong>Uso pessoal gratuito com Nubank (Meu Pluggy)</strong>
                <p>
                  Conecte seu Nubank em{' '}
                  <a href="https://meu.pluggy.ai" target="_blank" rel="noreferrer">
                    meu.pluggy.ai
                  </a>
                  , ative o conector <strong>MeuPluggy</strong> no dashboard da Pluggy e selecione{' '}
                  <strong>MeuPluggy</strong> ao clicar em <em>Conectar conta</em> abaixo.
                </p>
              </div>
            </div>

            {!loading && !configured && (
              <div className="of-banner of-banner-warn" role="alert">
                <AlertCircle size={18} />
                <div>
                  <strong>Credenciais da Pluggy não configuradas</strong>
                  <p>
                    Adicione <code>PLUGGY_CLIENT_ID</code> e <code>PLUGGY_CLIENT_SECRET</code> no arquivo{' '}
                    <code>.env</code> (local, sem prefixo <code>VITE_</code>) ou nas Environment Variables da Vercel e reinicie o servidor.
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
                    Execute o script <code>supabase/migrations/015_pluggy_open_finance.sql</code> no SQL Editor do seu projeto Supabase e clique em recarregar.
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

            {lastResult && (
              <div className="of-banner of-banner-success" role="status">
                <CheckCircle2 size={18} />
                <div className="of-result-content">
                  <strong>
                    Sincronização concluída: {lastResult.summary?.importedCount || 0} novo(s) lançamento(s)
                  </strong>
                  <p>
                    {lastResult.summary?.skippedCount || 0} já existente(s) ignorado(s) • período de{' '}
                    {lastResult.summary?.dateFrom} até {lastResult.summary?.dateTo}.
                    {lastResult.summary?.itemStatus === 'UPDATING' &&
                      ' O banco ainda está atualizando os dados — sincronize novamente em alguns instantes.'}
                  </p>
                  {lastResult.accounts?.length > 0 && (
                    <ul className="of-result-accounts">
                      {lastResult.accounts.map((acc) => (
                        <li key={acc.pluggyAccountId}>
                          <span>
                            {acc.name} {acc.created ? '(nova)' : ''}
                          </span>
                          <span>
                            +{acc.imported} • saldo {formatMoney(acc.balance)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {/* Controles de sincronização e ação principal */}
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
                  className="btn btn-outline"
                  onClick={() => setShowManualInput((prev) => !prev)}
                  disabled={!canConnect || isBusy}
                  title="Vincular diretamente usando o Item ID gerado no dashboard da Pluggy"
                >
                  <KeyRound size={15} />
                  <span>Usar Item ID</span>
                </button>
              </div>
            </div>

            <label className="of-sandbox-toggle">
              <input
                type="checkbox"
                checked={includeSandbox}
                onChange={(e) => setIncludeSandbox(e.target.checked)}
                disabled={isBusy}
              />
              <span>Incluir conectores Sandbox da Pluggy (para testes)</span>
            </label>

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

                    return (
                      <article key={conn.id || conn.item_id} className="of-connection-card">
                        <div className="of-connection-info">
                          <BankLogoBadge
                            logoId={resolveConnectorLogoId(conn.connector_name)}
                            name={conn.connector_name}
                            size={40}
                          />
                          <div className="of-connection-meta">
                            <div className="of-connection-title-row">
                              <strong>{conn.connector_name}</strong>
                              <span className={`of-status-pill tone-${statusInfo.tone}`}>
                                {statusInfo.label}
                              </span>
                            </div>
                            <small>Última sync: {formatSyncTimestamp(conn.last_synced_at)}</small>
                            {conn.last_sync_summary && (
                              <small className="of-sync-stats">
                                {conn.last_sync_summary.accountsCount || 0} conta(s) • +
                                {conn.last_sync_summary.importedCount || 0} importada(s) na última execução
                              </small>
                            )}
                          </div>
                        </div>

                        <div className="of-connection-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => syncItem(conn.item_id, { triggerRefresh: true, connectorName: conn.connector_name })}
                            disabled={isBusy || !canConnect}
                          >
                            <RefreshCw size={14} className={isSyncing ? 'of-spin' : ''} />
                            <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar'}</span>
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
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm of-danger-btn"
                            onClick={() => handleDisconnect(conn)}
                            disabled={isBusy}
                            title="Desvincular conexão (mantém transações já importadas)"
                            aria-label={`Desvincular ${conn.connector_name}`}
                          >
                            {isDeleting ? <Loader2 size={14} className="of-spin" /> : <Trash2 size={14} />}
                          </button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </section>

            <p className="of-footnote">
              Pagamentos de fatura são marcados como transferência neutra para evitar dupla contagem com as compras do cartão.
              As chaves secretas da Pluggy ficam apenas no servidor e nunca são enviadas ao navegador.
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

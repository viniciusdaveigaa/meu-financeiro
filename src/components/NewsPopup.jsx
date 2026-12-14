import { useMemo } from 'react'
import {
  Bell,
  Calendar,
  Check,
  CheckCheck,
  ChevronRight,
  Clock,
  Sparkles,
  Tag,
  X
} from 'lucide-react'
import { getCategoryMeta, groupUpdatesByDate } from '../utils/updatesService'

export function NewsPopup({
  isOpen,
  onClose,
  updates = [],
  unreadCount = 0,
  onMarkAsRead,
  onMarkAllAsRead,
  onOpenFullHistory
}) {
  if (!isOpen) return null

  const safeUpdates = Array.isArray(updates) ? updates : []
  // Agrupa as novidades mais recentes cronologicamente por dia
  const groupedUpdates = useMemo(() => {
    return groupUpdatesByDate(safeUpdates.slice(0, 10))
  }, [safeUpdates])

  const formatTime = (isoString) => {
    try {
      const date = new Date(isoString)
      return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    } catch {
      return ''
    }
  }

  return (
    <>
      {/* Backdrop transparente/escuro para fechar ao clicar fora */}
      <div className="news-popup-backdrop" onClick={onClose} />

      <aside
        className="news-popup-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="news-popup-title"
      >
        {/* Cabeçalho */}
        <header className="news-popup-header">
          <div className="news-title-row">
            <div className="news-icon-circle">
              <Sparkles size={16} />
            </div>
            <div>
              <h3 id="news-popup-title">Novidades do Sistema</h3>
              <span className="news-subtitle">
                {unreadCount > 0 ? (
                  <span className="text-emerald-bold">{unreadCount} {unreadCount === 1 ? 'não lida' : 'não lidas'}</span>
                ) : (
                  'Todas as novidades em dia'
                )}
              </span>
            </div>
          </div>

          <div className="news-header-actions">
            {unreadCount > 0 && (
              <button
                type="button"
                className="btn-mark-all-read"
                onClick={onMarkAllAsRead}
                title="Marcar todas as novidades como lidas"
              >
                <CheckCheck size={14} />
                <span>Marcar lidas</span>
              </button>
            )}
            <button
              type="button"
              className="btn-close-subtle modal-close-btn"
              onClick={onClose}
              aria-label="Fechar painel de novidades"
              title="Fechar"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Lista de Atualizações Recentes Agrupadas por Dia */}
        <div className="news-popup-body">
          {groupedUpdates.length === 0 ? (
            <div className="news-empty-state">
              <Bell size={32} className="text-muted" />
              <p>Nenhuma novidade recente publicada no momento.</p>
            </div>
          ) : (
            <div className="news-groups-container">
              {groupedUpdates.map((group) => (
                <section key={group.date} className="news-day-group">
                  <div className="news-day-header">
                    <span className="news-day-title-wrap">
                      <Calendar size={13} className="news-day-icon" />
                      <span>{group.label}</span>
                    </span>
                    <span className="news-day-badge">
                      {group.items.length} {group.items.length === 1 ? 'novidade' : 'novidades'}
                    </span>
                  </div>

                  <div className="news-day-items">
                    {group.items.map((item) => {
                      const meta = getCategoryMeta(item.category)
                      return (
                        <article
                          key={item.id}
                          className={`news-item-card ${item.isRead ? 'read' : 'unread'}`}
                        >
                          <div className="news-item-meta">
                            <span
                              className="category-pill"
                              style={{ color: meta.color, backgroundColor: meta.bg }}
                            >
                              {meta.label}
                            </span>
                            {item.version && (
                              <span className="version-pill">v{item.version}</span>
                            )}
                            <span className="news-item-date">
                              <Clock size={12} />
                              {formatTime(item.published_at)}
                            </span>
                            {!item.isRead && (
                              <span className="unread-dot-badge" title="Novidade não lida" />
                            )}
                          </div>

                          <h4 className="news-item-title">{item.title}</h4>
                          <p className="news-item-desc">{item.description}</p>

                          <div className="news-item-actions">
                            {!item.isRead ? (
                              <button
                                type="button"
                                className="btn-mark-read-item"
                                onClick={() => onMarkAsRead(item.id)}
                              >
                                <Check size={13} />
                                <span>Marcar como lida</span>
                              </button>
                            ) : (
                              <span className="read-status-label">
                                <CheckCheck size={12} />
                                Lida
                              </span>
                            )}
                          </div>
                        </article>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Rodapé com atalho para o histórico completo */}
        <footer className="news-popup-footer">
          <button
            type="button"
            className="btn-view-all-news"
            onClick={() => {
              onClose()
              onOpenFullHistory()
            }}
          >
            <span>Ver histórico completo de atualizações</span>
            <ChevronRight size={16} />
          </button>
        </footer>
      </aside>
    </>
  )
}


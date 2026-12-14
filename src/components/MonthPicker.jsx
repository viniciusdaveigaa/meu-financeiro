import { useEffect, useRef, useState } from 'react'
import { CalendarDays, CalendarRange, ChevronDown, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import {
  changeMonth,
  diffDaysInclusive,
  formatCustomRangeLabel,
  getMonthKey,
  getMonthRange,
  localISODate,
  monthNames,
  monthShortNames,
  shiftCustomRange,
  shiftIsoDate
} from '../utils/formatters'

export function MonthPicker({ month, onChange, customRange = null, onCustomRangeChange }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState(customRange ? 'custom' : 'month')
  const [viewYear, setViewYear] = useState(Number(month.slice(0, 4)))

  const monthRange = getMonthRange(month)
  const [draftFrom, setDraftFrom] = useState(customRange?.from || monthRange.from)
  const [draftTo, setDraftTo] = useState(customRange?.to || monthRange.to)
  const rootRef = useRef(null)

  const [year, monthNumber] = month.split('-').map(Number)
  const currentKey = getMonthKey(new Date())
  const todayIso = localISODate()
  const isCustom = Boolean(customRange?.from && customRange?.to)

  useEffect(() => {
    if (open) {
      setViewYear(year)
      setMode(isCustom ? 'custom' : 'month')
      const fallback = getMonthRange(month)
      setDraftFrom(customRange?.from || fallback.from)
      setDraftTo(customRange?.to || fallback.to)
    }
  }, [open, year, isCustom, customRange?.from, customRange?.to, month])

  useEffect(() => {
    if (!open) return
    const onPointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const selectMonth = (key) => {
    onCustomRangeChange?.(null)
    onChange(key)
    setOpen(false)
  }

  const handleStep = (direction) => {
    if (isCustom && onCustomRangeChange) {
      onCustomRangeChange(shiftCustomRange(customRange, direction))
    } else {
      onChange(changeMonth(month, direction))
    }
  }

  const invalidRange = Boolean(draftFrom && draftTo && draftFrom > draftTo)
  const canApplyCustom = Boolean(draftFrom && draftTo && !invalidRange)
  const selectedDaysCount = canApplyCustom ? diffDaysInclusive(draftFrom, draftTo) : 0

  const applyCustomRange = (e) => {
    e?.preventDefault()
    if (!canApplyCustom) return
    onCustomRangeChange?.({ from: draftFrom, to: draftTo })
    setOpen(false)
  }

  const applyPreset = (fromIso, toIso) => {
    setDraftFrom(fromIso)
    setDraftTo(toIso)
    onCustomRangeChange?.({ from: fromIso, to: toIso })
    setOpen(false)
  }

  const presets = [
    { label: '7 dias', from: shiftIsoDate(todayIso, -6), to: todayIso },
    { label: '15 dias', from: shiftIsoDate(todayIso, -14), to: todayIso },
    { label: '30 dias', from: shiftIsoDate(todayIso, -29), to: todayIso },
    { label: '90 dias', from: shiftIsoDate(todayIso, -89), to: todayIso },
    { label: 'Mês atual', from: `${currentKey}-01`, to: todayIso },
    { label: 'Este ano', from: `${todayIso.slice(0, 4)}-01-01`, to: todayIso }
  ]

  return (
    <div className={`month-picker ${isCustom ? 'is-custom-range' : ''}`} ref={rootRef}>
      <button
        type="button"
        className="mp-step"
        onClick={() => handleStep(-1)}
        aria-label={isCustom ? 'Período anterior' : 'Mês anterior'}
        title={isCustom ? 'Período anterior' : 'Mês anterior'}
      >
        <ChevronLeft size={18} />
      </button>

      <button
        type="button"
        className={`mp-trigger ${open ? 'open' : ''} ${isCustom ? 'is-custom' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={
          isCustom
            ? `Período personalizado: ${formatCustomRangeLabel(customRange.from, customRange.to)}`
            : `${monthNames[monthNumber - 1]} de ${year}`
        }
      >
        {isCustom ? <CalendarRange size={16} /> : <CalendarDays size={16} />}
        <span className="mp-label">
          {isCustom ? (
            <b>{formatCustomRangeLabel(customRange.from, customRange.to, { compact: true })}</b>
          ) : (
            <>
              {monthNames[monthNumber - 1]} <b>{year}</b>
            </>
          )}
        </span>
        <ChevronDown size={16} className="mp-caret" />
      </button>

      <button
        type="button"
        className="mp-step"
        onClick={() => handleStep(1)}
        aria-label={isCustom ? 'Próximo período' : 'Próximo mês'}
        title={isCustom ? 'Próximo período' : 'Próximo mês'}
      >
        <ChevronRight size={18} />
      </button>

      {open && (
        <div className="mp-popover" role="dialog" aria-label="Selecionar período">
          {onCustomRangeChange && (
            <div className="mp-mode-tabs" role="tablist" aria-label="Tipo de período">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'month'}
                className={`mp-mode-tab ${mode === 'month' ? 'active' : ''}`}
                onClick={() => setMode('month')}
              >
                <CalendarDays size={13} />
                <span>Por mês</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'custom'}
                className={`mp-mode-tab ${mode === 'custom' ? 'active' : ''}`}
                onClick={() => setMode('custom')}
              >
                <CalendarRange size={13} />
                <span>Personalizado</span>
              </button>
            </div>
          )}

          {mode === 'month' ? (
            <>
              <div className="mp-year">
                <button type="button" onClick={() => setViewYear((value) => value - 1)} aria-label="Ano anterior">
                  <ChevronLeft size={16} />
                </button>
                <strong>{viewYear}</strong>
                <button type="button" onClick={() => setViewYear((value) => value + 1)} aria-label="Próximo ano">
                  <ChevronRight size={16} />
                </button>
              </div>

              <div className="mp-grid">
                {monthShortNames.map((label, index) => {
                  const key = `${viewYear}-${String(index + 1).padStart(2, '0')}`
                  return (
                    <button
                      type="button"
                      key={key}
                      className={`mp-month ${!isCustom && key === month ? 'selected' : ''} ${key === currentKey ? 'current' : ''}`}
                      onClick={() => selectMonth(key)}
                      aria-pressed={!isCustom && key === month}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

              <div className="mp-footer">
                <button
                  type="button"
                  className="mp-today"
                  onClick={() => selectMonth(currentKey)}
                  disabled={!isCustom && month === currentKey}
                >
                  Ir para o mês atual
                </button>
              </div>
            </>
          ) : (
            <form className="mp-custom-form" onSubmit={applyCustomRange}>
              <div className="mp-presets">
                {presets.map((preset) => {
                  const active = isCustom && customRange.from === preset.from && customRange.to === preset.to
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      className={`mp-preset-chip ${active ? 'active' : ''}`}
                      onClick={() => applyPreset(preset.from, preset.to)}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>

              <div className="mp-date-inputs">
                <label className="mp-date-field">
                  <span>Data início</span>
                  <input
                    type="date"
                    value={draftFrom}
                    max={draftTo || undefined}
                    onChange={(e) => setDraftFrom(e.target.value)}
                    required
                  />
                </label>
                <label className="mp-date-field">
                  <span>Data fim</span>
                  <input
                    type="date"
                    value={draftTo}
                    min={draftFrom || undefined}
                    onChange={(e) => setDraftTo(e.target.value)}
                    required
                  />
                </label>
              </div>

              {invalidRange ? (
                <p className="mp-range-error">A data inicial não pode ser maior que a data final.</p>
              ) : canApplyCustom ? (
                <p className="mp-range-summary">
                  {selectedDaysCount} {selectedDaysCount === 1 ? 'dia selecionado' : 'dias selecionados'}
                </p>
              ) : null}

              <div className="mp-custom-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => {
                    onCustomRangeChange?.(null)
                    setMode('month')
                    setOpen(false)
                  }}
                >
                  <RotateCcw size={13} />
                  <span>Voltar ao mês</span>
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-xs"
                  disabled={!canApplyCustom}
                >
                  Aplicar período
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  )
}

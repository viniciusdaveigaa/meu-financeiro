import { useEffect, useMemo, useRef, useState } from 'react'
import { Building2, Check, ChevronDown, Wallet } from 'lucide-react'
import { buildAccountBankGroups, getAccountFilterInfo } from '../utils/accountGroups'
import { BankLogoBadge } from './ui'

function getAccountSubtitle(account) {
  if (account.kind === 'card') {
    return account.card_type === 'debit' ? 'Cartão de débito' : 'Cartão de crédito'
  }
  return 'Conta bancária'
}

export function AccountFilterPicker({ accounts = [], value = 'all', onChange }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)

  const groups = useMemo(() => buildAccountBankGroups(accounts), [accounts])
  const selectedInfo = useMemo(() => getAccountFilterInfo(value, accounts), [value, accounts])
  const isFiltered = selectedInfo.kind !== 'all'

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

  const handleSelect = (nextValue) => {
    onChange(nextValue)
    setOpen(false)
  }

  return (
    <div className="account-filter-picker" ref={rootRef}>
      <button
        type="button"
        className={`afp-trigger ${open ? 'open' : ''} ${isFiltered ? 'is-filtered' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={isFiltered ? `Filtrando por: ${selectedInfo.label}` : 'Exibindo todas as contas'}
      >
        {selectedInfo.kind === 'group' && selectedInfo.group ? (
          <BankLogoBadge
            logoId={selectedInfo.group.logo}
            accountName={selectedInfo.group.label}
            kind="account"
            size={20}
          />
        ) : selectedInfo.kind === 'single' && selectedInfo.account ? (
          <BankLogoBadge
            logoId={selectedInfo.account.logo}
            accountName={selectedInfo.account.name}
            kind={selectedInfo.account.kind}
            size={20}
          />
        ) : (
          <Wallet size={16} className="afp-wallet-icon" />
        )}
        <span className="afp-label">{selectedInfo.label}</span>
        <ChevronDown size={16} className={`afp-caret ${open ? 'rotated' : ''}`} />
      </button>

      {open && (
        <div className="afp-popover" role="listbox" aria-label="Filtrar painel por banco ou conta">
          <button
            type="button"
            role="option"
            aria-selected={!isFiltered}
            className={`afp-option ${!isFiltered ? 'selected' : ''}`}
            onClick={() => handleSelect('all')}
          >
            <span className="afp-option-icon">
              <Wallet size={16} />
            </span>
            <span className="afp-option-text">
              <strong>Todas as contas</strong>
              <small>Visão consolidada ({accounts.length})</small>
            </span>
            {!isFiltered && <Check size={15} className="afp-check" />}
          </button>

          <div className="afp-divider" aria-hidden="true" />

          <div className="afp-options-scroll">
            {groups.map((group) => {
              if (!group.isMulti) {
                const acc = group.accounts[0]
                const isSelected = value === acc.id
                return (
                  <button
                    key={acc.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`afp-option ${isSelected ? 'selected' : ''}`}
                    onClick={() => handleSelect(acc.id)}
                    title={acc.name}
                  >
                    <BankLogoBadge
                      logoId={acc.logo}
                      accountName={acc.name}
                      kind={acc.kind}
                      size={26}
                    />
                    <span className="afp-option-text">
                      <strong>{acc.name}</strong>
                      <small>{getAccountSubtitle(acc)}</small>
                    </span>
                    {isSelected && <Check size={15} className="afp-check" />}
                  </button>
                )
              }

              const isGroupSelected = value === group.id
              return (
                <div key={group.id} className="afp-bank-group">
                  <button
                    type="button"
                    role="option"
                    aria-selected={isGroupSelected}
                    className={`afp-option afp-option-bank ${isGroupSelected ? 'selected' : ''}`}
                    onClick={() => handleSelect(group.id)}
                    title={`Filtrar banco completo: ${group.label} (${group.subtitle})`}
                  >
                    <BankLogoBadge
                      logoId={group.logo}
                      accountName={group.label}
                      kind="account"
                      size={26}
                    />
                    <span className="afp-option-text">
                      <span className="afp-bank-title-line">
                        <strong>{group.label}</strong>
                        <span className="afp-bank-badge">
                          <Building2 size={10} />
                          Banco completo
                        </span>
                      </span>
                      <small>{group.subtitle}</small>
                    </span>
                    {isGroupSelected && <Check size={15} className="afp-check" />}
                  </button>

                  <div className="afp-bank-children">
                    {group.accounts.map((acc) => {
                      const isAccSelected = value === acc.id
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          role="option"
                          aria-selected={isAccSelected}
                          className={`afp-option afp-option-child ${isAccSelected ? 'selected' : ''}`}
                          onClick={() => handleSelect(acc.id)}
                          title={acc.name}
                        >
                          <BankLogoBadge
                            logoId={acc.logo}
                            accountName={acc.name}
                            kind={acc.kind}
                            size={22}
                          />
                          <span className="afp-option-text">
                            <strong>{acc.name}</strong>
                            <small>{getAccountSubtitle(acc)}</small>
                          </span>
                          {isAccSelected && <Check size={15} className="afp-check" />}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

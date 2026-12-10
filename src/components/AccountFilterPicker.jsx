import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Wallet } from 'lucide-react'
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

  const selectedAccount = value === 'all' ? null : accounts.find((acc) => acc.id === value) || null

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
        className={`afp-trigger ${open ? 'open' : ''} ${selectedAccount ? 'is-filtered' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={selectedAccount ? `Filtrando por: ${selectedAccount.name}` : 'Exibindo todas as contas'}
      >
        {selectedAccount ? (
          <BankLogoBadge
            logoId={selectedAccount.logo}
            accountName={selectedAccount.name}
            kind={selectedAccount.kind}
            size={20}
          />
        ) : (
          <Wallet size={16} className="afp-wallet-icon" />
        )}
        <span className="afp-label">
          {selectedAccount ? selectedAccount.name : 'Todas as contas'}
        </span>
        <ChevronDown size={16} className={`afp-caret ${open ? 'rotated' : ''}`} />
      </button>

      {open && (
        <div className="afp-popover" role="listbox" aria-label="Filtrar painel por conta">
          <button
            type="button"
            role="option"
            aria-selected={!selectedAccount}
            className={`afp-option ${!selectedAccount ? 'selected' : ''}`}
            onClick={() => handleSelect('all')}
          >
            <span className="afp-option-icon">
              <Wallet size={16} />
            </span>
            <span className="afp-option-text">
              <strong>Todas as contas</strong>
              <small>Visão consolidada ({accounts.length})</small>
            </span>
            {!selectedAccount && <Check size={15} className="afp-check" />}
          </button>

          <div className="afp-divider" aria-hidden="true" />

          <div className="afp-options-scroll">
            {accounts.map((acc) => {
              const isSelected = selectedAccount?.id === acc.id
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
            })}
          </div>
        </div>
      )}
    </div>
  )
}

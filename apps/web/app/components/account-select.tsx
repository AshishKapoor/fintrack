import { useTranslation } from 'react-i18next'

import type { Account } from '@/client/gen/pft'
import { SearchableSelect } from '@/components/searchable-select'

/**
 * Pick the account an expense is paid from or income is paid into.
 *
 * The choice becomes the transaction's balancing posting (see
 * lib/ledger.ts buildSplitPostings) - there is no account column to set.
 * Each option shows the account's type and currency, since a card and a
 * savings account with similar names behave very differently in a balance.
 */
export function AccountSelect({
  id,
  accounts,
  value,
  onChange,
  kind,
  className,
  disabled,
}: {
  id?: string
  accounts: Account[]
  value: number | null
  onChange: (accountId: number | null) => void
  /** Only changes the label: "Paid from" for expenses, "Paid into" for income. */
  kind?: 'income' | 'expense'
  className?: string
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const typeLabel = (type: string | undefined) =>
    t(`dimensions.accountTypes.${type ?? 'checking'}`, { defaultValue: type ?? '' })

  return (
    <SearchableSelect
      id={id}
      value={value}
      onChange={onChange}
      ariaLabel={kind === 'income' ? t('dimensions.accountIncome') : t('dimensions.account')}
      placeholder={t('dimensions.accountPlaceholder')}
      searchPlaceholder={t('dimensions.accountSearch')}
      emptyText={t('dimensions.noAccounts')}
      className={className}
      disabled={disabled}
      options={accounts.map((account) => ({
        value: account.id,
        label: account.name,
        description: [typeLabel(account.type), account.currency_code]
          .filter(Boolean)
          .join(' · '),
      }))}
    />
  )
}

import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'

import { TagChips } from '@/components/tag-multi-select'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency } from '@/context/currency-context'
import { cn } from '@/lib/utils'

/**
 * Renderers for the three dimension reports (see finance_services.py:
 * compute_category_breakdown / compute_tag_spending /
 * compute_account_summary). Amounts arrive as magnitudes - "how much was
 * spent" - already converted to the budget file's currency, except the
 * account summary, which stays in each account's own currency.
 */

export interface SubcategoryRow {
  subcategory_id: number | null
  subcategory: string | null
  amount: string
  percent_of_category: number | null
  percent: number | null
  transaction_count: number
}

export interface CategoryRow {
  category_id: number
  category: string
  kind: string
  group: string | null
  amount: string
  percent: number | null
  transaction_count: number
  subcategories: SubcategoryRow[]
}

export interface CategoryBreakdownResult {
  type: 'category_breakdown'
  start_date: string
  end_date: string
  currency_code: string
  total: string
  transaction_count: number
  missing_rate: boolean
  categories: CategoryRow[]
}

export interface TagRow {
  tag_id: number
  tag: string
  amount: string
  percent: number | null
  transaction_count: number
}

export interface TagTransactionRow {
  id: number
  transaction_date: string
  payee: string
  memo: string
  amount: string
  account: string
  categories: { category: string; subcategory: string | null }[]
  tags: { id: number; name: string }[]
}

export interface TagSpendingResult {
  type: 'tag_spending'
  start_date: string
  end_date: string
  currency_code: string
  total: string
  transaction_count: number
  overlap_amount: string
  missing_rate: boolean
  tags: TagRow[]
  categories: CategoryRow[]
  transactions: TagTransactionRow[]
  transactions_truncated: boolean
  filters: { tag_ids: number[]; tags_match: string }
}

export interface AccountSummaryRow {
  account_id: number
  name: string
  type: string
  is_archived: boolean
  currency_code: string
  opening_balance: string
  closing_balance: string
  converted_closing_balance: string | null
  income: string
  expenses: string
  transfers_in: string
  transfers_out: string
  net_change: string
  transaction_count: number
  trend: { year: number; month: number; income: string; expenses: string }[]
}

export interface AccountSummaryResult {
  type: 'account_summary'
  start_date: string
  end_date: string
  currency_code: string
  missing_rate: boolean
  accounts: AccountSummaryRow[]
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <p className='text-sm text-muted-foreground'>{label}</p>
      <p className={cn('text-2xl font-semibold tabular-nums', tone)}>{value}</p>
    </div>
  )
}

const percent = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)}%`)

/** Categories with an expandable subcategory drill-down per row. */
export function CategoryDrilldownTable({
  rows,
  currencyCode,
  dateRange,
}: {
  rows: CategoryRow[]
  currencyCode: string
  dateRange?: { start: string; end: string }
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<Set<number>>(new Set())
  const money = (value: string) => formatCurrency(Number(value), currencyCode)
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  if (rows.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('reportResult.empty')}</p>
  }

  const registerLink = (categoryId: number, subcategoryId?: number | null) => {
    const params = new URLSearchParams({ category: String(categoryId) })
    if (subcategoryId) params.set('subcategory', String(subcategoryId))
    if (dateRange) {
      params.set('start_date', dateRange.start)
      params.set('end_date', dateRange.end)
    }
    return `/transactions?${params.toString()}`
  }

  return (
    <Table scrollLabel={t('reportResult.byCategory')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('reportResult.category')}</TableHead>
          <TableHead className='text-right'>{t('reportResult.amount')}</TableHead>
          <TableHead className='text-right'>{t('reportResult.share')}</TableHead>
          <TableHead className='text-right'>{t('reportResult.transactions')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const isOpen = open.has(row.category_id)
          const hasChildren =
            row.subcategories.length > 1 ||
            (row.subcategories.length === 1 && row.subcategories[0].subcategory_id !== null)
          return (
            <Fragment key={row.category_id}>
              <TableRow>
                <TableCell className='font-medium'>
                  <div className='flex items-center gap-1'>
                    {hasChildren ? (
                      <Button
                        variant='ghost'
                        size='icon'
                        className='h-7 w-7 shrink-0'
                        aria-expanded={isOpen}
                        aria-label={t('reportResult.toggleSubcategories', {
                          name: row.category,
                        })}
                        onClick={() => toggle(row.category_id)}
                      >
                        <ChevronRight
                          className={cn('h-4 w-4 transition-transform', isOpen && 'rotate-90')}
                        />
                      </Button>
                    ) : (
                      <span className='h-7 w-7 shrink-0' aria-hidden='true' />
                    )}
                    <Link
                      to={registerLink(row.category_id)}
                      className='underline-offset-4 hover:underline'
                    >
                      {row.category}
                    </Link>
                  </div>
                </TableCell>
                <TableCell className='text-right tabular-nums'>{money(row.amount)}</TableCell>
                <TableCell className='text-right tabular-nums'>
                  <div className='flex items-center justify-end gap-2'>
                    <span
                      className='hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block'
                      aria-hidden='true'
                    >
                      <span
                        className='block h-full rounded-full bg-primary'
                        style={{ width: `${Math.max(0, Math.min(100, row.percent ?? 0))}%` }}
                      />
                    </span>
                    {percent(row.percent)}
                  </div>
                </TableCell>
                <TableCell className='text-right tabular-nums'>{row.transaction_count}</TableCell>
              </TableRow>
              {isOpen &&
                row.subcategories.map((sub) => (
                  <TableRow
                    key={`${row.category_id}-${sub.subcategory_id ?? 'none'}`}
                    className='bg-muted/30'
                  >
                    <TableCell className='pl-12 text-sm'>
                      {sub.subcategory_id ? (
                        <Link
                          to={registerLink(row.category_id, sub.subcategory_id)}
                          className='underline-offset-4 hover:underline'
                        >
                          {sub.subcategory}
                        </Link>
                      ) : (
                        <span className='text-muted-foreground'>
                          {t('reportResult.noSubcategory')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className='text-right text-sm tabular-nums'>
                      {money(sub.amount)}
                    </TableCell>
                    <TableCell className='text-right text-sm tabular-nums text-muted-foreground'>
                      {t('reportResult.ofCategory', {
                        percent: percent(sub.percent_of_category),
                      })}
                    </TableCell>
                    <TableCell className='text-right text-sm tabular-nums'>
                      {sub.transaction_count}
                    </TableCell>
                  </TableRow>
                ))}
            </Fragment>
          )
        })}
      </TableBody>
    </Table>
  )
}

export function CategoryBreakdownView({ result }: { result: CategoryBreakdownResult }) {
  const { t } = useTranslation()
  const categories = result.categories ?? []
  return (
    <div className='space-y-4'>
      <div className='grid gap-4 sm:grid-cols-2'>
        <Figure
          label={t('reportResult.total')}
          value={formatCurrency(Number(result.total), result.currency_code)}
        />
        <Figure label={t('reportResult.transactions')} value={String(result.transaction_count)} />
      </div>
      {result.missing_rate && (
        <p className='text-sm text-muted-foreground'>{t('reportResult.partial')}</p>
      )}
      <CategoryDrilldownTable
        rows={categories}
        currencyCode={result.currency_code}
        dateRange={{ start: result.start_date, end: result.end_date }}
      />
    </div>
  )
}

export function TagSpendingView({ result }: { result: TagSpendingResult }) {
  const { t } = useTranslation()
  const money = (value: string) => formatCurrency(Number(value), result.currency_code)
  const overlap = Number(result.overlap_amount ?? 0)
  const tagIds = result.filters?.tag_ids ?? []
  // Tolerate a partial payload (an older saved definition, a server that
  // omitted an empty list) rather than blanking the whole page.
  const tags = result.tags ?? []
  const categories = result.categories ?? []
  const transactions = result.transactions ?? []

  return (
    <div className='space-y-6'>
      <div className='grid gap-4 sm:grid-cols-2'>
        <Figure label={t('reportResult.tagTotal')} value={money(result.total)} tone='text-expense' />
        <Figure label={t('reportResult.transactions')} value={String(result.transaction_count)} />
      </div>
      {result.missing_rate && (
        <p className='text-sm text-muted-foreground'>{t('reportResult.partial')}</p>
      )}
      {tags.length > 1 && (
        <p className='text-sm text-muted-foreground'>
          {overlap > 0
            ? t('reportResult.tagOverlap', { amount: money(result.overlap_amount) })
            : t('reportResult.tagNoOverlap')}
        </p>
      )}

      {tags.length > 0 && (
        <section className='space-y-2'>
          <h3 className='text-sm font-semibold'>{t('reportResult.byTag')}</h3>
          <Table scrollLabel={t('reportResult.byTag')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('reportResult.tag')}</TableHead>
                <TableHead className='text-right'>{t('reportResult.amount')}</TableHead>
                <TableHead className='text-right'>{t('reportResult.transactions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tags.map((row) => (
                <TableRow key={row.tag_id}>
                  <TableCell className='font-medium'>
                    <Link
                      to={`/transactions?tags=${row.tag_id}`}
                      className='underline-offset-4 hover:underline'
                    >
                      {row.tag}
                    </Link>
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>{money(row.amount)}</TableCell>
                  <TableCell className='text-right tabular-nums'>{row.transaction_count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      <section className='space-y-2'>
        <h3 className='text-sm font-semibold'>{t('reportResult.byCategory')}</h3>
        <CategoryDrilldownTable rows={categories} currencyCode={result.currency_code} />
      </section>

      <section className='space-y-2'>
        <div className='flex items-center justify-between gap-2'>
          <h3 className='text-sm font-semibold'>{t('reportResult.tagTransactions')}</h3>
          {tagIds.length > 0 && (
            <Button variant='link' size='sm' className='h-auto p-0' asChild>
              <Link
                to={`/transactions?tags=${tagIds.join(',')}${
                  result.filters?.tags_match === 'all' ? '&tags_match=all' : ''
                }&start_date=${result.start_date}&end_date=${result.end_date}`}
              >
                {t('reportResult.openInRegister')}
              </Link>
            </Button>
          )}
        </div>
        {transactions.length === 0 ? (
          <p className='text-sm text-muted-foreground'>{t('reportResult.empty')}</p>
        ) : (
          <Table scrollLabel={t('reportResult.tagTransactions')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('reportResult.date')}</TableHead>
                <TableHead>{t('reportResult.description')}</TableHead>
                <TableHead>{t('reportResult.category')}</TableHead>
                <TableHead>{t('reportResult.account')}</TableHead>
                <TableHead>{t('reportResult.tags')}</TableHead>
                <TableHead className='text-right'>{t('reportResult.amount')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transactions.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className='whitespace-nowrap'>{row.transaction_date}</TableCell>
                  <TableCell>{row.memo || row.payee}</TableCell>
                  <TableCell className='text-sm'>
                    {row.categories
                      .map((leg) => (leg.subcategory ? `${leg.category} › ${leg.subcategory}` : leg.category))
                      .join(', ')}
                  </TableCell>
                  <TableCell className='text-sm'>{row.account}</TableCell>
                  <TableCell>
                    <TagChips names={row.tags.map((tag) => tag.name)} />
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>{money(row.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {result.transactions_truncated && (
          <p className='text-xs text-muted-foreground'>{t('reportResult.truncated')}</p>
        )}
      </section>
    </div>
  )
}

export function AccountSummaryView({ result }: { result: AccountSummaryResult }) {
  const { t, i18n } = useTranslation()
  const accounts = result.accounts ?? []
  const months = Array.from(
    new Set(
      accounts.flatMap((row) => (row.trend ?? []).map((point) => `${point.year}-${point.month}`)),
    ),
  )
    .map((key) => key.split('-').map(Number) as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const monthLabel = ([year, month]: [number, number]) =>
    new Intl.DateTimeFormat(i18n.language, { month: 'short', year: '2-digit' }).format(
      new Date(year, month - 1, 1),
    )
  const withSpending = accounts.filter((row) => (row.trend ?? []).length > 0)

  if (accounts.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('reportResult.empty')}</p>
  }

  return (
    <div className='space-y-6'>
      {result.missing_rate && (
        <p className='text-sm text-muted-foreground'>{t('reportResult.partial')}</p>
      )}
      <Table scrollLabel={t('reportResult.accounts')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('reportResult.account')}</TableHead>
            <TableHead className='text-right'>{t('reportResult.openingBalance')}</TableHead>
            <TableHead className='text-right'>{t('reportResult.moneyIn')}</TableHead>
            <TableHead className='text-right'>{t('reportResult.moneyOut')}</TableHead>
            <TableHead className='text-right'>{t('reportResult.transfers')}</TableHead>
            <TableHead className='text-right'>{t('reportResult.closingBalance')}</TableHead>
            <TableHead className='text-right'>{t('reportResult.transactions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {accounts.map((row) => {
            const money = (value: string) => formatCurrency(Number(value), row.currency_code)
            const transfersNet = Number(row.transfers_in) - Number(row.transfers_out)
            return (
              <TableRow key={row.account_id}>
                <TableCell>
                  <div className='flex flex-col'>
                    <Link
                      to={`/transactions?account=${row.account_id}&start_date=${result.start_date}&end_date=${result.end_date}`}
                      className='font-medium underline-offset-4 hover:underline'
                    >
                      {row.name}
                    </Link>
                    <span className='text-xs text-muted-foreground'>
                      {t(`dimensions.accountTypes.${row.type}`, { defaultValue: row.type })} ·{' '}
                      {row.currency_code}
                    </span>
                  </div>
                </TableCell>
                <TableCell className='text-right tabular-nums'>{money(row.opening_balance)}</TableCell>
                <TableCell className='text-right tabular-nums text-income'>{money(row.income)}</TableCell>
                <TableCell className='text-right tabular-nums text-expense'>{money(row.expenses)}</TableCell>
                <TableCell className='text-right tabular-nums text-muted-foreground'>
                  {transfersNet === 0 ? '—' : `${transfersNet > 0 ? '+' : '−'}${money(String(Math.abs(transfersNet)))}`}
                </TableCell>
                <TableCell className='text-right font-medium tabular-nums'>
                  {money(row.closing_balance)}
                  {row.currency_code !== result.currency_code &&
                    row.converted_closing_balance !== null && (
                      <span className='block text-xs font-normal text-muted-foreground'>
                        ≈ {formatCurrency(Number(row.converted_closing_balance), result.currency_code)}
                      </span>
                    )}
                </TableCell>
                <TableCell className='text-right tabular-nums'>{row.transaction_count}</TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>

      {withSpending.length > 0 && months.length > 0 && (
        <section className='space-y-2'>
          <h3 className='text-sm font-semibold'>{t('reportResult.spendingTrend')}</h3>
          <Table scrollLabel={t('reportResult.spendingTrend')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('reportResult.account')}</TableHead>
                {months.map((key) => (
                  <TableHead key={key.join('-')} className='text-right'>
                    {monthLabel(key)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {withSpending.map((row) => (
                <TableRow key={row.account_id}>
                  <TableCell className='font-medium'>{row.name}</TableCell>
                  {months.map(([year, month]) => {
                    const point = row.trend.find((item) => item.year === year && item.month === month)
                    return (
                      <TableCell key={`${year}-${month}`} className='text-right tabular-nums'>
                        {point ? formatCurrency(Number(point.expenses), row.currency_code) : '—'}
                      </TableCell>
                    )
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}
    </div>
  )
}

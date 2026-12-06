'use client'

import type { LedgerTransaction } from '@/client/gen/pft/ledgerTransaction'
import { useV1FinanceTransactionsList } from '@/client/gen/pft/v1/v1'
import { displayFields } from '@/lib/ledger'
import { SearchableSelect } from '@/components/searchable-select'
import { TagChips, TagMultiSelect } from '@/components/tag-multi-select'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { useAllAccounts, useAllCategories, useAllSubcategories } from '@/lib/finance-lists'
import {
  idsFromParam,
  subcategoriesFor,
  transactionFilterParams,
} from '@/lib/transaction-dimensions'
import { AddTransactionDialog } from '@/components/add-transaction-dialog'
import { AddTransferDialog } from '@/components/add-transfer-dialog'
import { DeleteTransactionAlert } from '@/components/delete-transaction-alert'
import { EditTransactionDialog } from '@/components/edit-transaction-dialog'
import { ImportTransactionsDialog } from '@/components/import-transactions-dialog'
import { LoadError } from '@/components/load-error'
import { InlineTransactionRow } from '@/components/inline-transaction-row'
import { AnimateSpinner } from '@/components/spinner'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { CurrencyDisplay } from '@/components/ui/currency-display'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { EmptyPlaceholder } from '@/components/ui/empty-placeholder'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import Typography from '@/components/ui/typography'
import { formatDateForApi } from '@/lib/date'
import { downloadFile, serializeExport } from '@/lib/export'
import { cn } from '@/lib/utils'
import { format } from 'date-fns'
import type { DateRange } from 'react-day-picker'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarIcon,
  CircleDollarSign,
  Download,
  Filter,
  MoreHorizontal,
  Pencil,
  Repeat,
  Search,
  Trash,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'

const ORDERING: Record<'newest' | 'oldest' | 'highest' | 'lowest', string> = {
  newest: '-transaction_date',
  oldest: 'transaction_date',
  highest: '-amount',
  lowest: 'amount',
}

export default function TransactionsPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  // The command palette's "Add transaction" action lands here with ?new=1 so
  // opening the dialog does not need its own route - see command-menu.tsx.
  // Read directly into the initial state (rather than an effect) so the
  // dialog is already open on first paint, with no ?new=1 -> render -> effect
  // -> setState -> re-render round trip.
  const [showAddTransaction, setShowAddTransaction] = useState(
    () => searchParams.get('new') === '1',
  )
  // Handed to AddTransactionDialog so it can return focus here on close - the
  // button lives outside the Dialog's own tree, so Radix has no trigger of
  // its own to restore focus to.
  const addTransactionTriggerRef = useRef<HTMLButtonElement>(null)
  const [showAddTransfer, setShowAddTransfer] = useState(false)
  const [showImport, setShowImport] = useState(() => searchParams.get('import') === '1')
  const [showEditTransaction, setShowEditTransaction] = useState(false)
  const [showDeleteAlert, setShowDeleteAlert] = useState(false)
  const [selectedTransaction, setSelectedTransaction] = useState<LedgerTransaction | null>(null)
  const [inlineEditId, setInlineEditId] = useState<number | null>(null)
  // Dimension filters start from the URL, so the tags page, the accounts
  // page and the reports can link straight to a filtered register
  // (/transactions?tags=3, ?account=2, ?category=5&start_date=...).
  const [dateRange, setDateRange] = useState<DateRange | undefined>(() => {
    const from = searchParams.get('start_date')
    const to = searchParams.get('end_date')
    if (!from && !to) return undefined
    return {
      from: from ? new Date(`${from}T00:00:00`) : undefined,
      to: to ? new Date(`${to}T00:00:00`) : undefined,
    }
  })
  const [accountFilter, setAccountFilter] = useState<number | null>(
    () => idsFromParam(searchParams.get('account'))[0] ?? null,
  )
  const [categoryFilter, setCategoryFilter] = useState<number | null>(
    () => idsFromParam(searchParams.get('category'))[0] ?? null,
  )
  const [subcategoryFilter, setSubcategoryFilter] = useState<number | null>(
    () => idsFromParam(searchParams.get('subcategory'))[0] ?? null,
  )
  const [tagFilter, setTagFilter] = useState<number[]>(() => idsFromParam(searchParams.get('tags')))
  const [tagsMatch, setTagsMatch] = useState<'any' | 'all'>(() =>
    searchParams.get('tags_match') === 'all' ? 'all' : 'any',
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [transactionType, setTransactionType] = useState<'all' | 'income' | 'expense'>('all')
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'highest' | 'lowest'>('newest')
  const [currentPage, setCurrentPage] = useState(1)
  const [debouncedSearch, setDebouncedSearch] = useState('')

  // Also has to run when ?new=1 arrives on a navigation that does not remount
  // this page. Triggering the palette's action while already on /transactions
  // only changes the search params, so the initializer above never re-runs and
  // the dialog would otherwise stay shut. Depends on searchParams for exactly
  // that case; deleting the param on the way through keeps it idempotent, and
  // makes the setState a no-op when the initializer already opened the dialog.
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setShowAddTransaction(true)
      const next = new URLSearchParams(searchParams)
      next.delete('new')
      setSearchParams(next, { replace: true })
    }
    // Same for ?import=1, the Setup section's "Import" entry.
    if (searchParams.get('import') === '1') {
      setShowImport(true)
      const next = new URLSearchParams(searchParams)
      next.delete('import')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  // Debounced so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  const { data: allAccounts } = useAllAccounts()
  const { data: allCategories } = useAllCategories()
  const { data: allSubcategories } = useAllSubcategories()

  const dimensionParams = transactionFilterParams({
    accountId: accountFilter,
    categoryId: categoryFilter,
    subcategoryId: subcategoryFilter,
    tagIds: tagFilter,
    tagsMatch,
    startDate: dateRange?.from ? formatDateForApi(dateRange.from) : null,
    // A range with only a start is that one day, as the single-date
    // filter this replaced always was.
    endDate: dateRange?.to
      ? formatDateForApi(dateRange.to)
      : dateRange?.from
        ? formatDateForApi(dateRange.from)
        : null,
  })
  const hasDimensionFilters = Object.keys(dimensionParams).length > 0
  const isFiltering = Boolean(debouncedSearch || transactionType !== 'all' || hasDimensionFilters)
  const clearDimensionFilters = () => {
    setAccountFilter(null)
    setCategoryFilter(null)
    setSubcategoryFilter(null)
    setTagFilter([])
    setTagsMatch('any')
    setDateRange(undefined)
  }

  // Any filter change invalidates the current page number. Adjusting state
  // during render (with a tracked previous value) is React's sanctioned
  // alternative to a setState-in-effect cascade.
  const filterKey = `${debouncedSearch}|${transactionType}|${sortOrder}|${JSON.stringify(dimensionParams)}`
  const [previousFilterKey, setPreviousFilterKey] = useState(filterKey)
  if (filterKey !== previousFilterKey) {
    setPreviousFilterKey(filterKey)
    setCurrentPage(1)
  }

  const {
    data: transactions,
    isLoading: isLoadingTransactions,
    error: transactionsError,
    mutate: refreshTransactions,
  } = useV1FinanceTransactionsList({
    page: currentPage,
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(transactionType !== 'all' ? { type: transactionType } : {}),
    // account / category / subcategory / tags / date range - applied by the
    // API across the whole ledger, so paging and ordering stay correct.
    ...dimensionParams,
    ordering: ORDERING[sortOrder],
  })

  // Landing past the last page (e.g. after deleting the only row on it)
  // snaps back to page 1 - also adjusted during render, not in an effect.
  if (transactions?.count === 0 && currentPage > 1) {
    setCurrentPage(1)
  }

  if (isLoadingTransactions) {
    return <AnimateSpinner size={64} />
  }

  // A failed request must not fall through to "No transactions yet".
  if (transactionsError && !transactions) {
    return (
      <div className='space-y-4 p-4 sm:p-6'>
        <Typography variant='h2' as='h1'>
          {t('transactionsPage.title')}
        </Typography>
        <LoadError what={t('loadError.transactions')} onRetry={() => void refreshTransactions()} />
      </div>
    )
  }

  // Search, type, date and ordering are applied by the API across the whole
  // ledger. Doing it here only ever filtered the current page, so the result
  // count disagreed with what was shown.
  const filteredTransactions = Array.isArray(transactions?.results) ? transactions.results : []
  // The whole ledger is empty (not just this filtered view) - the friendly
  // onboarding message below instead of the plain "No transactions found"
  // row. The inline add row above the table stays visible either way: a
  // brand new account is exactly when the fast, no-dialog entry point
  // matters most, so it must not hide behind an empty-state early return.
  const hasNoTransactionsAtAll = !isFiltering && transactions?.count === 0

  const exportTransactions = (format: 'csv' | 'json') => {
    if (!filteredTransactions.length) {
      toast.error(t('transactionsPage.exportEmpty'))
      return
    }

    const rows = filteredTransactions.map((transaction) => {
      const display = displayFields(transaction)
      return {
        id: transaction.id,
        date: transaction.transaction_date,
        title: display.title,
        payee: display.payeeName,
        category: display.categoryName || 'Uncategorized',
        subcategory: display.subcategoryName,
        account: display.accountName,
        tags: display.tagNames.join(', '),
        type: display.kind,
        amount: display.amount.toFixed(2),
      }
    })

    const { content, mimeType, extension } = serializeExport(rows, format)
    const filename = `fintrack-transactions-${formatDateForApi(new Date())}.${extension}`
    downloadFile(content, filename, mimeType)
    toast.success(t('transactionsPage.exported', { format: extension.toUpperCase() }))
  }

  return (
    <div className='space-y-4 p-4 sm:p-6'>
      <div className='flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'>
        <Typography variant='h2' as='h1'>{t('transactionsPage.title')}</Typography>
        {/* Phones: the primary action spans the row and comes first, the two
            secondary actions share the row beneath it. */}
        <div className='grid grid-cols-2 gap-2 sm:flex sm:items-center'>
          <Button variant='outline' onClick={() => setShowImport(true)}>
            <Upload className='mr-2 h-4 w-4' />
            {t('transactionsPage.import')}
          </Button>
          <Button variant='outline' onClick={() => setShowAddTransfer(true)}>
            <Repeat className='mr-2 h-4 w-4' />
            {t('transactionsPage.addTransfer')}
          </Button>
          <Button
            ref={addTransactionTriggerRef}
            className='order-first col-span-2 sm:order-none'
            onClick={() => setShowAddTransaction(true)}
          >
            {t('transactionsPage.addTransaction')}
          </Button>
        </div>
      </div>

      <div className='flex flex-col gap-4 md:flex-row md:items-center md:justify-between'>
        <div className='flex flex-1 flex-wrap items-center gap-2 sm:flex-nowrap'>
          <div className='relative basis-full sm:basis-auto sm:flex-1'>
            <Search className='pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
            <Input
              type='search'
              placeholder={t('transactionsPage.searchPlaceholder')}
              className='w-full pl-8'
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant='outline' className='gap-1'>
                <Filter className='h-4 w-4' /> {t('transactionsPage.filter')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-[200px]'>
              <DropdownMenuCheckboxItem
                checked={transactionType === 'all'}
                onCheckedChange={() => setTransactionType('all')}
              >
                {t('transactionsPage.filterAll')}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={transactionType === 'income'}
                onCheckedChange={() => setTransactionType('income')}
              >
                {t('transactionsPage.filterIncome')}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={transactionType === 'expense'}
                onCheckedChange={() => setTransactionType('expense')}
              >
                {t('transactionsPage.filterExpense')}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant='outline'
                aria-label={t('transactionsPage.dateRange')}
                className='min-w-0 flex-1 justify-start gap-1 sm:w-[220px] sm:flex-none'
              >
                <CalendarIcon className='h-4 w-4 shrink-0' />
                <span className='truncate'>
                  {dateRange?.from
                    ? dateRange.to && dateRange.to.getTime() !== dateRange.from.getTime()
                      ? t('transactionsPage.dateRangeValue', {
                          from: format(dateRange.from, 'dd MMM yy'),
                          to: format(dateRange.to, 'dd MMM yy'),
                        })
                      : format(dateRange.from, 'MMM dd, yyyy')
                    : t('transactionsPage.selectDate')}
                </span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className='w-auto p-0' align='start'>
              <Calendar mode='range' selected={dateRange} onSelect={setDateRange} />
            </PopoverContent>
          </Popover>
        </div>
        <div className='flex items-center gap-2'>
          <Select
            value={sortOrder}
            onValueChange={(value) => setSortOrder(value as typeof sortOrder)}
          >
            <SelectTrigger aria-label={t('transactionsPage.sortBy')} className='flex-1 sm:w-[180px] sm:flex-none'>
              <SelectValue placeholder={t('transactionsPage.sortBy')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='newest'>{t('transactionsPage.sortNewest')}</SelectItem>
              <SelectItem value='oldest'>{t('transactionsPage.sortOldest')}</SelectItem>
              <SelectItem value='highest'>{t('transactionsPage.sortHighest')}</SelectItem>
              <SelectItem value='lowest'>{t('transactionsPage.sortLowest')}</SelectItem>
            </SelectContent>
          </Select>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant='outline' size='icon' className='h-9 w-9'>
                <Download className='h-4 w-4' />
                <span className='sr-only'>{t('transactionsPage.export')}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end'>
              <DropdownMenuItem onClick={() => exportTransactions('csv')}>
                {t('transactionsPage.exportCsv')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => exportTransactions('json')}>
                {t('transactionsPage.exportJson')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div
        className='grid gap-2 sm:grid-cols-2 lg:grid-cols-4'
        role='group'
        aria-label={t('transactionsPage.dimensionFilters')}
      >
        <SearchableSelect
          value={accountFilter}
          onChange={setAccountFilter}
          ariaLabel={t('transactionsPage.filterAccount')}
          placeholder={t('transactionsPage.allAccounts')}
          clearLabel={t('transactionsPage.allAccounts')}
          options={(allAccounts ?? []).map((account) => ({
            value: account.id,
            label: account.name,
            description: account.is_archived ? t('dimensions.archived') : account.currency_code,
          }))}
        />
        <SearchableSelect
          value={categoryFilter}
          onChange={(next) => {
            setCategoryFilter(next)
            setSubcategoryFilter(null)
          }}
          ariaLabel={t('transactionsPage.filterCategory')}
          placeholder={t('transactionsPage.allCategories')}
          clearLabel={t('transactionsPage.allCategories')}
          options={(allCategories ?? []).map((category) => ({
            value: category.id,
            label: category.name,
            description:
              category.kind === 'income' ? t('addTransaction.income') : t('addTransaction.expense'),
          }))}
        />
        <SearchableSelect
          value={subcategoryFilter}
          onChange={setSubcategoryFilter}
          disabled={!categoryFilter}
          ariaLabel={t('transactionsPage.filterSubcategory')}
          placeholder={
            categoryFilter
              ? t('transactionsPage.allSubcategories')
              : t('dimensions.subcategoryPickCategoryFirst')
          }
          clearLabel={t('transactionsPage.allSubcategories')}
          options={subcategoriesFor(allSubcategories, categoryFilter, subcategoryFilter).map(
            (sub) => ({ value: sub.id, label: sub.name }),
          )}
        />
        <TagMultiSelect
          budgetFileId={null}
          allowCreate={false}
          value={tagFilter}
          onChange={setTagFilter}
        />
        {(tagFilter.length > 1 || hasDimensionFilters) && (
          <div className='flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4'>
            {tagFilter.length > 1 && (
              <SegmentedControl
                aria-label={t('transactionsPage.tagsMatch')}
                value={tagsMatch}
                onValueChange={(value) => setTagsMatch(value as 'any' | 'all')}
              >
                <SegmentedControlItem value='any'>
                  {t('transactionsPage.tagsMatchAny')}
                </SegmentedControlItem>
                <SegmentedControlItem value='all'>
                  {t('transactionsPage.tagsMatchAll')}
                </SegmentedControlItem>
              </SegmentedControl>
            )}
            {hasDimensionFilters && (
              <Button variant='ghost' size='sm' onClick={clearDimensionFilters}>
                <X className='mr-1 h-4 w-4' />
                {t('transactionsPage.clearFilters')}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('transactionsPage.date')}</TableHead>
              <TableHead>{t('transactionsPage.titleColumn')}</TableHead>
              <TableHead>{t('transactionsPage.category')}</TableHead>
              <TableHead>{t('transactionsPage.account')}</TableHead>
              <TableHead>{t('transactionsPage.tags')}</TableHead>
              <TableHead className='text-left'>{t('transactionsPage.amount')}</TableHead>
              <TableHead className='w-[80px]'>{t('transactionsPage.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <InlineTransactionRow onDone={() => void refreshTransactions()} />
            {isLoadingTransactions ? (
              <TableRow>
                <TableCell colSpan={7} className='text-center'>
                  <AnimateSpinner size={14} />
                </TableCell>
              </TableRow>
            ) : filteredTransactions?.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className='text-center'>
                  {hasNoTransactionsAtAll ? (
                    <EmptyPlaceholder
                      icon={<CircleDollarSign className='w-12 h-12' />}
                      title={t('transactionsPage.emptyTitle')}
                      description={t('transactionsPage.emptyDescription')}
                      action={
                        <Button variant='outline' onClick={() => setShowImport(true)}>
                          <Upload className='mr-2 h-4 w-4' />
                          {t('transactionsPage.importStatement')}
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyPlaceholder title={''} description={''}>
                      {t('transactionsPage.noneFound')}
                    </EmptyPlaceholder>
                  )}
                </TableCell>
              </TableRow>
            ) : (
              filteredTransactions?.map((transaction) => {
                if (inlineEditId === transaction.id) {
                  return (
                    <InlineTransactionRow
                      key={transaction.id}
                      transaction={transaction}
                      onDone={() => setInlineEditId(null)}
                      onCancel={() => setInlineEditId(null)}
                    />
                  )
                }

                const display = displayFields(transaction)
                // A transfer has two account legs and no category leg.
                const isTransfer = transaction.posting_lines.every((line) => line.category === null)
                const categoryLabel = isTransfer
                  ? t('transactions.transfer')
                  : display.isSplit
                    ? t('transactions.splitCount', { count: display.categoryCount })
                    : display.categoryName || t('transactions.uncategorized')
                const accountLabel = isTransfer
                  ? transaction.posting_lines
                      .filter((line) => line.account !== null)
                      .map((line) => line.account_name || '')
                      .join(' → ')
                  : display.accountName

                const canEditInline = !isTransfer && !display.isSplit
                const openEdit = () => {
                  if (canEditInline) {
                    setInlineEditId(transaction.id)
                  } else {
                    setSelectedTransaction(transaction)
                    setShowEditTransaction(true)
                  }
                }

                return (
                  <TableRow
                    key={transaction.id}
                    tabIndex={0}
                    className='cursor-default focus-visible:bg-muted/50 focus-visible:outline-none'
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        openEdit()
                      } else if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault()
                        setSelectedTransaction(transaction)
                        setShowDeleteAlert(true)
                      }
                    }}
                  >
                    <TableCell>
                      {format(new Date(transaction.transaction_date), 'dd MMM yyyy')}
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-col'>
                        <span>{display.title}</span>
                        {display.payeeName && display.payeeName !== display.title && (
                          <span className='text-xs text-muted-foreground'>{display.payeeName}</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {display.isSplit ? (
                        <span className='text-muted-foreground'>{categoryLabel}</span>
                      ) : (
                        <div className='flex flex-col'>
                          <span>{categoryLabel}</span>
                          {display.subcategoryName && (
                            <span className='text-xs text-muted-foreground'>
                              {display.subcategoryName}
                            </span>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className='text-sm'>{accountLabel}</TableCell>
                    <TableCell>
                      <TagChips names={display.tagNames} className='max-w-48' />
                    </TableCell>
                    <TableCell>
                      <div className='flex items-center gap-2'>
                        {display.kind === 'income' ? (
                          <ArrowUpIcon className='h-4 w-4 text-income' />
                        ) : (
                          <ArrowDownIcon className='h-4 w-4 text-expense' />
                        )}
                        <span
                          className={cn(
                            'tabular-nums',
                            display.kind === 'income' ? 'text-income' : 'text-expense',
                          )}
                        >
                          <CurrencyDisplay amount={display.amount} />
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant='ghost' size='icon' className='h-8 w-8'>
                            <MoreHorizontal className='h-4 w-4' />
                            <span className='sr-only'>{t('transactionsPage.openMenu')}</span>
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align='end'>
                          <DropdownMenuItem onClick={openEdit}>
                            <Pencil className='mr-2 h-4 w-4' />
                            {t('transactionsPage.edit')}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setSelectedTransaction(transaction)
                              setShowDeleteAlert(true)
                            }}
                            className='text-destructive focus:text-destructive'
                          >
                            <Trash className='mr-2 h-4 w-4' />
                            {t('transactionsPage.delete')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      <div className='flex items-center justify-between'>
        <div className='text-sm text-muted-foreground'>
          <Trans
            i18nKey='transactionsPage.showing'
            values={{ shown: filteredTransactions.length, total: transactions?.count || 0 }}
            components={{ strong: <strong /> }}
          />
        </div>
        <div className='flex items-center gap-2'>
          <Button
            variant='outline'
            size='sm'
            disabled={!transactions?.previous}
            onClick={() => setCurrentPage((prev) => prev - 1)}
          >
            {t('transactionsPage.previous')}
          </Button>
          <Button
            variant='outline'
            size='sm'
            disabled={!transactions?.next}
            onClick={() => setCurrentPage((prev) => prev + 1)}
          >
            {t('transactionsPage.next')}
          </Button>
        </div>
      </div>

      <AddTransactionDialog
        open={showAddTransaction}
        onOpenChange={setShowAddTransaction}
        triggerRef={addTransactionTriggerRef}
      />
      <ImportTransactionsDialog open={showImport} onOpenChange={setShowImport} />
      <AddTransferDialog
        open={showAddTransfer}
        onOpenChange={setShowAddTransfer}
        onCreated={() => {
          void refreshTransactions(undefined, { revalidate: true })
        }}
      />
      {selectedTransaction && (
        <>
          <EditTransactionDialog
            open={showEditTransaction}
            onOpenChange={setShowEditTransaction}
            transaction={selectedTransaction}
          />
          <DeleteTransactionAlert
            open={showDeleteAlert}
            onOpenChange={setShowDeleteAlert}
            transactionId={String(selectedTransaction.id)}
            currentPage={currentPage}
          />
        </>
      )}
    </div>
  )
}

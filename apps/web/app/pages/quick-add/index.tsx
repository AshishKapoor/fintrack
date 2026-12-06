'use client'

import { format } from 'date-fns'
import { CalendarIcon, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  v1FinancePayeesSuggestedCategoryRetrieve,
  v1FinanceTransactionsCreate,
} from '@/client/gen/pft/v1/v1'
import { AccountSelect } from '@/components/account-select'
import { CategorySelect, SubcategorySelect } from '@/components/category-fields'
import { InstallPrompt } from '@/components/install-prompt'
import { PayeeCombobox } from '@/components/payee-combobox'
import { TagMultiSelect } from '@/components/tag-multi-select'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { accountForSave, useAccountChoice, useEntryLists } from '@/lib/entry-form'
import { getDefaultBudgetFileId } from '@/lib/finance-client'
import { buildPostings, useInvalidateLedger, type TransactionKind } from '@/lib/ledger'
import { reconcileSubcategory, rememberAccount } from '@/lib/transaction-dimensions'
import { cn } from '@/lib/utils'

/**
 * The mobile quick-capture screen ROADMAP.md's Phase 1 asks for:
 * amount -> payee (autocomplete that learns payee -> category) -> done.
 * Reachable from the sidebar, the command palette, the phone's tab bar and
 * (once installed) the manifest's "Quick Add" shortcut - see
 * public/manifest.webmanifest. Saves through the normal generated client, so
 * it inherits httpPFTClient's offline mutation queue for free: a save
 * attempted with no connection is queued and replayed automatically once one
 * returns, rather than lost.
 *
 * Still amount-first: the account starts on the one used last, a known
 * payee fills category *and* subcategory, and the rarely-changed date and
 * notes sit behind "More details" - so the common entry stays
 * amount -> payee -> save.
 */
export default function QuickAddPage() {
  const { t } = useTranslation()
  const amountRef = useRef<HTMLInputElement>(null)

  const [amount, setAmount] = useState('')
  const [kind, setKind] = useState<TransactionKind>('expense')
  const [payeeId, setPayeeId] = useState<number | null>(null)
  const [payeeName, setPayeeName] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [subcategoryId, setSubcategoryId] = useState<number | null>(null)
  const [tagIds, setTagIds] = useState<number[]>([])
  const [date, setDate] = useState<Date>(new Date())
  const [memo, setMemo] = useState('')
  const [showMore, setShowMore] = useState(false)
  const [categoryTouched, setCategoryTouched] = useState(false)
  const [wasSuggested, setWasSuggested] = useState(false)
  const [suggestionSource, setSuggestionSource] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const lists = useEntryLists(kind)
  const [accountId, setAccountId] = useAccountChoice(lists.suggestedAccountId)
  const refreshLedger = useInvalidateLedger()

  useEffect(() => {
    amountRef.current?.focus()
  }, [])

  // Learn from history: the payee's most-used category (and, within it, its
  // most-used subcategory), prefilled but never overriding a category the
  // person already picked for this entry. Clearing the payee resets
  // wasSuggested at the point it's cleared (the combobox's onChange below),
  // not reactively here - a bare early return keeps every setState in this
  // effect inside the fetch callback, not the effect body.
  useEffect(() => {
    if (!payeeId) return
    let cancelled = false
    v1FinancePayeesSuggestedCategoryRetrieve(String(payeeId)).then((result) => {
      if (cancelled) return
      if (result.category && !categoryTouched) {
        setCategoryId(result.category)
        setSubcategoryId(result.subcategory ?? null)
        setWasSuggested(true)
        setSuggestionSource(result.source ?? null)
      }
    })
    return () => {
      cancelled = true
    }
    // categoryTouched is read, not depended on: re-fetching on every keypress
    // that flips it would fight the user's own edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payeeId])

  const canSave =
    amount !== '' &&
    Number(amount) > 0 &&
    !!categoryId &&
    (accountId !== null || lists.accounts.length === 0) &&
    !saving

  const resetForNext = () => {
    // The account deliberately stays: consecutive entries are usually paid
    // the same way. Everything specific to the last entry clears.
    setAmount('')
    setPayeeId(null)
    setPayeeName('')
    setCategoryId(null)
    setSubcategoryId(null)
    setTagIds([])
    setMemo('')
    setDate(new Date())
    setCategoryTouched(false)
    setWasSuggested(false)
    setSuggestionSource(null)
    amountRef.current?.focus()
  }

  const switchKind = (next: TransactionKind) => {
    setKind(next)
    setCategoryId(null)
    setSubcategoryId(null)
    setCategoryTouched(false)
  }

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    try {
      const [budgetFileId, postingAccountId] = await Promise.all([
        getDefaultBudgetFileId(),
        accountForSave(accountId),
      ])
      rememberAccount(budgetFileId, postingAccountId)
      await v1FinanceTransactionsCreate({
        budget_file: budgetFileId,
        transaction_date: format(date, 'yyyy-MM-dd'),
        payee: payeeId,
        memo,
        tags: tagIds,
        postings: buildPostings(
          postingAccountId,
          categoryId as number,
          amount,
          kind,
          subcategoryId,
        ),
      } as never)
      await refreshLedger()
      toast.success(t('quickAdd.saved'))
      resetForNext()
    } catch (err) {
      if (err && typeof err === 'object' && 'queued' in err) {
        toast.success(t('quickAdd.savedOffline'))
        resetForNext()
      } else {
        console.error('Failed to save transaction:', err)
        toast.error(t('quickAdd.error'))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className='mx-auto flex min-h-full max-w-sm flex-col gap-5 p-4 sm:p-6'>
      <div>
        <h1 className='text-2xl font-semibold'>{t('quickAdd.title')}</h1>
        <p className='text-sm text-muted-foreground'>{t('quickAdd.subtitle')}</p>
      </div>

      <InstallPrompt />

      <div className='flex gap-2'>
        <Button
          type='button'
          variant={kind === 'expense' ? 'default' : 'outline'}
          className='flex-1'
          aria-pressed={kind === 'expense'}
          onClick={() => switchKind('expense')}
        >
          {t('quickAdd.expense')}
        </Button>
        <Button
          type='button'
          variant={kind === 'income' ? 'default' : 'outline'}
          className='flex-1'
          aria-pressed={kind === 'income'}
          onClick={() => switchKind('income')}
        >
          {t('quickAdd.income')}
        </Button>
      </div>

      <div className='grid gap-2'>
        <Label htmlFor='quick-add-amount'>{t('quickAdd.amount')}</Label>
        <Input
          ref={amountRef}
          id='quick-add-amount'
          type='number'
          inputMode='decimal'
          min='0'
          step='0.01'
          placeholder='0.00'
          className='h-16 text-center text-4xl font-semibold tabular-nums'
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => {
            // Enter from the amount saves when everything else is already
            // filled in (a remembered account + a suggested category).
            if (e.key === 'Enter' && canSave) {
              e.preventDefault()
              void save()
            }
          }}
        />
      </div>

      <div className='grid gap-2'>
        <Label>{t('quickAdd.payee')}</Label>
        <PayeeCombobox
          budgetFileId={lists.budgetFileId}
          value={payeeId}
          onChange={(id, name) => {
            setPayeeId(id)
            setPayeeName(name ?? '')
            if (!id) {
              setWasSuggested(false)
              setSuggestionSource(null)
            }
          }}
        />
      </div>

      <div className='grid gap-2'>
        <Label htmlFor='quick-add-category'>{t('quickAdd.category')}</Label>
        <CategorySelect
          id='quick-add-category'
          className='h-12'
          categories={lists.categories}
          value={categoryId}
          onChange={(next) => {
            setCategoryId(next)
            setSubcategoryId((current) =>
              reconcileSubcategory(lists.subcategories, next, current),
            )
            setCategoryTouched(true)
          }}
        />
        {wasSuggested && categoryId && !categoryTouched && (
          <p className='text-xs text-muted-foreground'>
            {suggestionSource === 'ai'
              ? t('quickAdd.categorySuggestedByAi')
              : t('quickAdd.categorySuggested', { payee: payeeName })}
          </p>
        )}
      </div>

      <div className='grid gap-2'>
        <Label htmlFor='quick-add-subcategory'>
          {t('dimensions.subcategory')}{' '}
          <span className='font-normal text-muted-foreground'>{t('dimensions.optional')}</span>
        </Label>
        <SubcategorySelect
          id='quick-add-subcategory'
          className='h-12'
          subcategories={lists.subcategories}
          categoryId={categoryId}
          value={subcategoryId}
          onChange={setSubcategoryId}
        />
      </div>

      <div className='grid gap-2'>
        <Label htmlFor='quick-add-account'>
          {kind === 'income' ? t('dimensions.accountIncome') : t('dimensions.account')}
        </Label>
        <AccountSelect
          id='quick-add-account'
          className='h-12'
          kind={kind}
          accounts={lists.accounts}
          value={accountId}
          onChange={setAccountId}
        />
      </div>

      <div className='grid gap-2'>
        <Label htmlFor='quick-add-tags'>
          {t('dimensions.tags')}{' '}
          <span className='font-normal text-muted-foreground'>{t('dimensions.optional')}</span>
        </Label>
        <TagMultiSelect
          id='quick-add-tags'
          budgetFileId={lists.budgetFileId}
          value={tagIds}
          onChange={setTagIds}
        />
      </div>

      <div className='grid gap-3'>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='justify-between px-0 text-muted-foreground hover:bg-transparent'
          aria-expanded={showMore}
          aria-controls='quick-add-more'
          onClick={() => setShowMore((open) => !open)}
        >
          <span>
            {t('quickAdd.moreDetails')}
            {!showMore && (
              <span className='ml-2 text-xs'>
                {format(date, 'PP')}
                {memo ? ` · ${t('quickAdd.notes')}` : ''}
              </span>
            )}
          </span>
          <ChevronDown
            className={cn('h-4 w-4 transition-transform', showMore && 'rotate-180')}
            aria-hidden='true'
          />
        </Button>
        {showMore && (
          <div id='quick-add-more' className='grid gap-4'>
            <div className='grid gap-2'>
              <Label htmlFor='quick-add-date'>{t('addTransaction.date')}</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    id='quick-add-date'
                    variant='outline'
                    className='h-12 w-full justify-start font-normal'
                  >
                    <CalendarIcon className='mr-2 h-4 w-4' />
                    {format(date, 'PPP')}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className='w-auto p-0'>
                  <Calendar
                    mode='single'
                    selected={date}
                    onSelect={(next) => next && setDate(next)}
                    autoFocus
                  />
                </PopoverContent>
              </Popover>
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='quick-add-notes'>{t('quickAdd.notes')}</Label>
              <Textarea
                id='quick-add-notes'
                rows={2}
                placeholder={t('quickAdd.notesPlaceholder')}
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
              />
            </div>
          </div>
        )}
      </div>

      <Button
        size='lg'
        className={cn('h-14 text-lg')}
        disabled={!canSave}
        onClick={save}
      >
        {saving ? t('quickAdd.saving') : t('quickAdd.save')}
      </Button>
    </div>
  )
}

'use client'

import type { LedgerTransaction } from '@/client/gen/pft/ledgerTransaction'
import { v1FinanceTransactionsUpdate } from '@/client/gen/pft/v1/v1'
import {
  accountLegOf,
  buildSplitPostings,
  splitsFromTransaction,
  useInvalidateLedger,
  type SplitLeg,
  type TransactionKind,
} from '@/lib/ledger'
import { accountForSave, useEntryLists } from '@/lib/entry-form'
import { AccountSelect } from '@/components/account-select'
import { CategorySubcategoryFields } from '@/components/category-fields'
import { TagMultiSelect } from '@/components/tag-multi-select'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PayeeCombobox } from '@/components/payee-combobox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { SplitPostingsEditor } from '@/components/split-postings-editor'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { format } from 'date-fns'
import { CalendarIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

export function EditTransactionDialog({
  open,
  onOpenChange,
  transaction,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  transaction: LedgerTransaction
}) {
  const { t } = useTranslation()
  const [kind, setKind] = useState<TransactionKind>('expense')
  const [date, setDate] = useState<Date | undefined>(new Date())
  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [subcategoryId, setSubcategoryId] = useState<number | null>(null)
  const [accountId, setAccountId] = useState<number | null>(null)
  const [tagIds, setTagIds] = useState<number[]>([])
  const [payeeId, setPayeeId] = useState<number | null>(null)
  const [splitMode, setSplitMode] = useState(false)
  const [splits, setSplits] = useState<SplitLeg[]>([
    { categoryId: 0, subcategoryId: null, amount: '' },
  ])

  // The account already on this transaction stays selectable even if it has
  // since been archived - editing a memo must not silently move the money.
  const originalAccountId = accountLegOf(transaction)?.account ?? null
  const lists = useEntryLists(kind, originalAccountId)
  const refreshLedger = useInvalidateLedger()

  // Initialize form with transaction data. Deferred a tick so the setState
  // burst runs outside the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    const id = setTimeout(initialise, 0)
    return () => clearTimeout(id)

    function initialise() {
      if (!transaction) return
      const legs = splitsFromTransaction(transaction)
      const categoryLegs = transaction.posting_lines.filter((line) => line.category !== null)
      const raw = categoryLegs.reduce((sum, leg) => sum + Number(leg.amount), 0)
      const inferredKind: TransactionKind = raw < 0 ? 'income' : 'expense'
      const total = categoryLegs.reduce((sum, leg) => sum + Math.abs(Number(leg.amount)), 0)

      setKind(inferredKind)
      setTitle(transaction.memo || `Transaction ${transaction.id}`)
      setAmount(total.toFixed(2))
      setPayeeId(transaction.payee ?? null)
      setAccountId(accountLegOf(transaction)?.account ?? null)
      setTagIds([...(transaction.tags ?? [])])

      if (legs.length > 1) {
        setSplitMode(true)
        setSplits(legs)
        setCategoryId(null)
        setSubcategoryId(null)
      } else {
        setSplitMode(false)
        setCategoryId(legs[0]?.categoryId ?? null)
        setSubcategoryId(legs[0]?.subcategoryId ?? null)
        setSplits([
          {
            categoryId: legs[0]?.categoryId ?? 0,
            subcategoryId: legs[0]?.subcategoryId ?? null,
            amount: total.toFixed(2),
          },
        ])
      }

      if (transaction.transaction_date) {
        setDate(new Date(transaction.transaction_date))
      }
    }
  }, [transaction])

  const toggleSplitMode = (enabled: boolean) => {
    setSplitMode(enabled)
    if (enabled) {
      setSplits([{ categoryId: categoryId ?? 0, subcategoryId, amount }])
    } else if (splits[0]?.categoryId) {
      setCategoryId(splits[0].categoryId)
      setSubcategoryId(splits[0].subcategoryId ?? null)
    }
  }

  const handleUpdateTransaction = async () => {
    if (!date) return

    try {
      // A PUT replaces the posting set wholesale: the API deletes the old legs
      // and writes the new balanced set, keeping the invariant intact. Tags
      // are sent explicitly so removing the last one really removes it.
      const postingAccountId = await accountForSave(accountId)
      const effectiveSplits: SplitLeg[] = splitMode
        ? splits
        : [{ categoryId: categoryId as number, subcategoryId, amount }]
      await v1FinanceTransactionsUpdate(String(transaction.id), {
        budget_file: transaction.budget_file,
        transaction_date: format(date, 'yyyy-MM-dd'),
        memo: title,
        payee: payeeId,
        tags: tagIds,
        postings: buildSplitPostings(postingAccountId, effectiveSplits, kind),
      } as never)

      await refreshLedger()

      toast.success(t('editTransaction.updated'))
      onOpenChange(false)
    } catch (err) {
      console.error('Failed to update transaction:', err)
      toast.error(t('editTransaction.updateFailed'))
    }
  }

  if (lists.isLoadingCategories) {
    return null
  }

  const splitTotalValid =
    !splitMode ||
    (splits.length > 0 &&
      splits.every((split) => split.categoryId && Number(split.amount) > 0) &&
      Math.abs(
        splits.reduce((sum, split) => sum + Math.abs(Number(split.amount || 0)), 0) -
          Math.abs(Number(amount || 0)),
      ) < 0.005)

  const canSave =
    !!title &&
    !!amount &&
    (splitMode ? splitTotalValid : !!categoryId) &&
    (accountId !== null || lists.accounts.length === 0)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('editTransaction.title')}</DialogTitle>
          <DialogDescription>{t('editTransaction.description')}</DialogDescription>
        </DialogHeader>
        <div className='grid gap-4 py-4'>
          <div className='grid gap-2'>
            <Label htmlFor='transaction-type'>{t('addTransaction.type')}</Label>
            <RadioGroup
              id='transaction-type'
              value={kind}
              onValueChange={(value) => {
                setKind(value as TransactionKind)
                setCategoryId(null)
                setSubcategoryId(null)
              }}
              className='flex'
            >
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='expense' id='expense' />
                <Label htmlFor='expense' className='cursor-pointer'>
                  {t('addTransaction.expense')}
                </Label>
              </div>
              <div className='flex items-center space-x-2 ml-4'>
                <RadioGroupItem value='income' id='income' />
                <Label htmlFor='income' className='cursor-pointer'>
                  {t('addTransaction.income')}
                </Label>
              </div>
            </RadioGroup>
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='title'>{t('addTransaction.titleLabel')}</Label>
            <Input
              id='title'
              placeholder={t('addTransaction.titlePlaceholder')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className='grid gap-2'>
            <Label>{t('transactions.payee')}</Label>
            <PayeeCombobox
              budgetFileId={lists.budgetFileId ?? transaction.budget_file ?? null}
              value={payeeId}
              onChange={setPayeeId}
            />
          </div>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='grid gap-2'>
              <Label htmlFor='amount'>{t('addTransaction.amount')}</Label>
              <Input
                id='amount'
                type='number'
                placeholder='0.00'
                step='0.01'
                min='0'
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='date'>{t('addTransaction.date')}</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    id='date'
                    variant='outline'
                    className={cn(
                      'w-full justify-start text-left font-normal',
                      !date && 'text-muted-foreground',
                    )}
                  >
                    <CalendarIcon className='mr-2 h-4 w-4' />
                    {date ? format(date, 'PPP') : <span>{t('addTransaction.pickDate')}</span>}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className='w-auto p-0'>
                  <Calendar mode='single' selected={date} onSelect={setDate} />
                </PopoverContent>
              </Popover>
            </div>
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='account'>
              {kind === 'income' ? t('dimensions.accountIncome') : t('dimensions.account')}
            </Label>
            <AccountSelect
              id='account'
              kind={kind}
              accounts={lists.accounts}
              value={accountId}
              onChange={setAccountId}
            />
          </div>
          <div className='flex items-center justify-between'>
            <Label htmlFor='split-mode-edit' className='cursor-pointer font-normal'>
              {t('transactions.splitTransaction')}
            </Label>
            <Switch id='split-mode-edit' checked={splitMode} onCheckedChange={toggleSplitMode} />
          </div>
          {splitMode ? (
            <SplitPostingsEditor
              categories={lists.categories}
              subcategories={lists.subcategories}
              totalAmount={amount}
              splits={splits}
              onChange={setSplits}
            />
          ) : (
            <CategorySubcategoryFields
              categories={lists.categories}
              subcategories={lists.subcategories}
              categoryId={categoryId}
              subcategoryId={subcategoryId}
              categoryEmptyText={
                kind === 'income'
                  ? t('editTransaction.noIncomeCategories')
                  : t('editTransaction.noExpenseCategories')
              }
              onChange={(next) => {
                setCategoryId(next.categoryId)
                setSubcategoryId(next.subcategoryId)
              }}
            />
          )}
          <div className='grid gap-2'>
            <Label htmlFor='tags'>
              {t('dimensions.tags')}{' '}
              <span className='font-normal text-muted-foreground'>{t('dimensions.optional')}</span>
            </Label>
            <TagMultiSelect
              id='tags'
              budgetFileId={lists.budgetFileId ?? transaction.budget_file ?? null}
              value={tagIds}
              onChange={setTagIds}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type='submit' onClick={handleUpdateTransaction} disabled={!canSave}>
            {t('editTransaction.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

'use client'

import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { CalendarIcon } from 'lucide-react'
import { format } from 'date-fns'
import { cn } from '@/lib/utils'
import { AccountSelect } from '@/components/account-select'
import { CategorySubcategoryFields } from '@/components/category-fields'
import { PayeeCombobox } from '@/components/payee-combobox'
import { SplitPostingsEditor } from '@/components/split-postings-editor'
import { TagMultiSelect } from '@/components/tag-multi-select'
import { v1FinanceTransactionsCreate } from '@/client/gen/pft/v1/v1'
import { getDefaultBudgetFileId } from '@/lib/finance-client'
import { accountForSave, useAccountChoice, useEntryLists } from '@/lib/entry-form'
import {
  buildSplitPostings,
  useInvalidateLedger,
  type SplitLeg,
  type TransactionKind,
} from '@/lib/ledger'
import { rememberAccount } from '@/lib/transaction-dimensions'
import { toast } from 'sonner'

const EMPTY_SPLIT: SplitLeg = { categoryId: 0, subcategoryId: null, amount: '' }

export function AddTransactionDialog({
  open,
  onOpenChange,
  triggerRef,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  // The visible "Add transaction" button lives in the parent page, not inside
  // this Dialog's tree, so Radix has no DialogTrigger to return focus to on
  // close - onCloseAutoFocus below does that restoration by hand.
  triggerRef?: RefObject<HTMLButtonElement | null>
}) {
  const { t } = useTranslation()
  const [kind, setKind] = useState<TransactionKind>('expense')
  const [date, setDate] = useState<Date | undefined>(new Date())
  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [subcategoryId, setSubcategoryId] = useState<number | null>(null)
  const [tagIds, setTagIds] = useState<number[]>([])
  const [payeeId, setPayeeId] = useState<number | null>(null)
  const [splitMode, setSplitMode] = useState(false)
  const [splits, setSplits] = useState<SplitLeg[]>([EMPTY_SPLIT])
  const [saving, setSaving] = useState(false)

  // Native finance categories through the generated SDK: the classification
  // field is `kind`, and ids are Category ids. No adapter, no /me round-trip
  // (the old create path fetched the user only to send an id the API ignored).
  const lists = useEntryLists(kind)
  const [accountId, setAccountId, resetAccount] = useAccountChoice(lists.suggestedAccountId)
  const refreshLedger = useInvalidateLedger()

  const resetForm = () => {
    setTitle('')
    setAmount('')
    setCategoryId(null)
    setSubcategoryId(null)
    setTagIds([])
    setPayeeId(null)
    setSplitMode(false)
    setSplits([EMPTY_SPLIT])
    setDate(new Date())
    setKind('expense')
    resetAccount()
  }

  const toggleSplitMode = (enabled: boolean) => {
    setSplitMode(enabled)
    if (enabled) {
      setSplits([{ categoryId: categoryId ?? 0, subcategoryId, amount }])
    } else if (splits[0]?.categoryId) {
      setCategoryId(splits[0].categoryId)
      setSubcategoryId(splits[0].subcategoryId ?? null)
    }
  }

  const handleCreateTransaction = async () => {
    if (!date || saving) return
    setSaving(true)
    try {
      const [budgetFileId, postingAccountId] = await Promise.all([
        getDefaultBudgetFileId(),
        accountForSave(accountId),
      ])
      const effectiveSplits: SplitLeg[] = splitMode
        ? splits
        : [{ categoryId: categoryId as number, subcategoryId, amount }]
      await v1FinanceTransactionsCreate({
        budget_file: budgetFileId,
        transaction_date: format(date, 'yyyy-MM-dd'),
        memo: title,
        payee: payeeId,
        tags: tagIds,
        postings: buildSplitPostings(postingAccountId, effectiveSplits, kind),
      } as never)
      rememberAccount(budgetFileId, postingAccountId)
      await refreshLedger()
      toast.success(t('addTransaction.created'))
      onOpenChange(false)
      resetForm()
    } catch (err) {
      console.error('Failed to create transaction:', err)
      toast.error(t('addTransaction.createFailed'))
    } finally {
      setSaving(false)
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
    (accountId !== null || lists.accounts.length === 0) &&
    !saving

  return (
    <Dialog open={open} onOpenChange={(next) => {
      onOpenChange(next)
      if (!next) resetForm()
    }}>
      <DialogContent
        className='max-h-[90dvh] overflow-y-auto sm:max-w-lg'
        onCloseAutoFocus={(event) => {
          if (!triggerRef?.current) return
          event.preventDefault()
          triggerRef.current.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('addTransaction.title')}</DialogTitle>
          <DialogDescription>{t('addTransaction.description')}</DialogDescription>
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
                setSplits([EMPTY_SPLIT])
              }}
              className='flex gap-4'
            >
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='expense' id='expense' />
                <Label htmlFor='expense' className='cursor-pointer'>
                  {t('addTransaction.expense')}
                </Label>
              </div>
              <div className='flex items-center space-x-2'>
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
              budgetFileId={lists.budgetFileId}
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
                min='0'
                step='0.01'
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
                  <Calendar mode='single' selected={date} onSelect={setDate} autoFocus />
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
            <Label htmlFor='split-mode' className='cursor-pointer font-normal'>
              {t('transactions.splitTransaction')}
            </Label>
            <Switch id='split-mode' checked={splitMode} onCheckedChange={toggleSplitMode} />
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
              budgetFileId={lists.budgetFileId}
              value={tagIds}
              onChange={setTagIds}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type='submit' onClick={handleCreateTransaction} disabled={!canSave}>
            {saving ? t('addTransaction.saving') : t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

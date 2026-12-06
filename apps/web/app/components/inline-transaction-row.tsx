import { format } from 'date-fns'
import { Calendar as CalendarIcon, Check, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { LedgerTransaction } from '@/client/gen/pft/ledgerTransaction'
import {
  v1FinanceTransactionsCreate,
  v1FinanceTransactionsUpdate,
} from '@/client/gen/pft/v1/v1'
import { AccountSelect } from '@/components/account-select'
import { CategorySelect, SubcategorySelect } from '@/components/category-fields'
import { PayeeCombobox } from '@/components/payee-combobox'
import { TagMultiSelect } from '@/components/tag-multi-select'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { TableCell, TableRow } from '@/components/ui/table'
import { accountForSave, useEntryLists } from '@/lib/entry-form'
import { getDefaultBudgetFileId } from '@/lib/finance-client'
import {
  accountLegOf,
  buildPostings,
  displayFields,
  useInvalidateLedger,
  type TransactionKind,
} from '@/lib/ledger'
import { reconcileSubcategory, rememberAccount } from '@/lib/transaction-dimensions'

interface DraftState {
  date: Date
  payeeId: number | null
  categoryId: number | null
  subcategoryId: number | null
  /** undefined: not touched yet - follow the suggested default account. */
  accountId: number | null | undefined
  tagIds: number[]
  amount: string
  kind: TransactionKind
  memo: string
}

function emptyDraft(): DraftState {
  return {
    date: new Date(),
    payeeId: null,
    categoryId: null,
    subcategoryId: null,
    accountId: undefined,
    tagIds: [],
    amount: '',
    kind: 'expense',
    memo: '',
  }
}

function draftFromTransaction(transaction: LedgerTransaction): DraftState {
  const display = displayFields(transaction)
  return {
    date: new Date(transaction.transaction_date),
    payeeId: transaction.payee ?? null,
    categoryId: display.categoryId,
    subcategoryId: display.subcategoryId,
    accountId: accountLegOf(transaction)?.account ?? null,
    tagIds: [...(transaction.tags ?? [])],
    amount: display.amount.toFixed(2),
    kind: display.kind,
    memo: display.title,
  }
}

/**
 * One table row, editable in place - the "keyboard-first" register entry
 * ROADMAP.md's Phase 1 asks for. Used two ways: pinned at the top of the
 * table with no `transaction` prop (always-open quick-add), and swapped in
 * for a specific row when its Edit action is clicked. Split transactions
 * (more than one category leg) fall back to the full dialog instead of
 * rendering here - a single amount/category pair per row doesn't have room
 * for an arbitrary split, and the dialog already handles that case well.
 *
 * Columns match the register: date | payee | category + subcategory |
 * account | tags | amount | actions.
 */
export function InlineTransactionRow({
  transaction,
  onDone,
  onCancel,
}: {
  transaction?: LedgerTransaction
  onDone: () => void
  onCancel?: () => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<DraftState>(() =>
    transaction ? draftFromTransaction(transaction) : emptyDraft(),
  )
  const [saving, setSaving] = useState(false)
  const amountRef = useRef<HTMLInputElement>(null)

  const originalAccountId = transaction ? (accountLegOf(transaction)?.account ?? null) : null
  const lists = useEntryLists(draft.kind, originalAccountId)
  const accountId = draft.accountId === undefined ? lists.suggestedAccountId : draft.accountId
  const refreshLedger = useInvalidateLedger()

  useEffect(() => {
    // Desktop's keyboard-first entry wants the cursor waiting in the amount
    // field. On a touch screen that same focus opens the on-screen keyboard as
    // soon as the register loads and scrolls the table sideways to the amount
    // column, so only take focus when there is a fine pointer to type alongside.
    if (!transaction && window.matchMedia('(pointer: fine)').matches) {
      amountRef.current?.focus()
    }
  }, [transaction])

  const canSave =
    draft.amount !== '' &&
    Number(draft.amount) > 0 &&
    !!draft.categoryId &&
    (accountId !== null || lists.accounts.length === 0)

  const reset = () => setDraft(emptyDraft())

  const save = async () => {
    if (!canSave || saving) return
    setSaving(true)
    try {
      const postingAccountId = await accountForSave(accountId)
      const postings = buildPostings(
        postingAccountId,
        draft.categoryId as number,
        draft.amount,
        draft.kind,
        draft.subcategoryId,
      )
      if (transaction) {
        await v1FinanceTransactionsUpdate(String(transaction.id), {
          budget_file: transaction.budget_file,
          transaction_date: format(draft.date, 'yyyy-MM-dd'),
          memo: draft.memo,
          payee: draft.payeeId,
          tags: draft.tagIds,
          postings,
        } as never)
        toast.success(t('editTransaction.updated'))
      } else {
        const budgetFileId = await getDefaultBudgetFileId()
        await v1FinanceTransactionsCreate({
          budget_file: budgetFileId,
          transaction_date: format(draft.date, 'yyyy-MM-dd'),
          memo: draft.memo || (draft.payeeId ? '' : 'Transaction'),
          payee: draft.payeeId,
          tags: draft.tagIds,
          postings,
        } as never)
        rememberAccount(budgetFileId, postingAccountId)
        toast.success(t('addTransaction.created'))
        reset()
      }
      await refreshLedger()
      onDone()
    } catch (err) {
      console.error('Failed to save transaction:', err)
      toast.error(t('quickAdd.error'))
    } finally {
      setSaving(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void save()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (transaction) onCancel?.()
      else reset()
    }
  }

  return (
    <TableRow className='bg-muted/30' onKeyDown={handleKeyDown}>
      <TableCell>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant='outline' size='sm' className='w-full justify-start font-normal'>
              <CalendarIcon className='mr-2 h-3.5 w-3.5' />
              {format(draft.date, 'dd MMM')}
            </Button>
          </PopoverTrigger>
          <PopoverContent className='w-auto p-0'>
            <Calendar
              mode='single'
              selected={draft.date}
              onSelect={(date) => date && setDraft((d) => ({ ...d, date }))}
            />
          </PopoverContent>
        </Popover>
      </TableCell>
      <TableCell>
        <div className='flex items-center gap-2'>
          <Select
            value={draft.kind}
            onValueChange={(value) =>
              setDraft((d) => ({
                ...d,
                kind: value as TransactionKind,
                categoryId: null,
                subcategoryId: null,
              }))
            }
          >
            <SelectTrigger aria-label={t('transactions.kind')} className='w-28 shrink-0'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='expense'>{t('quickAdd.expense')}</SelectItem>
              <SelectItem value='income'>{t('quickAdd.income')}</SelectItem>
            </SelectContent>
          </Select>
          <div className='min-w-0 flex-1'>
            <PayeeCombobox
              budgetFileId={lists.budgetFileId ?? transaction?.budget_file ?? null}
              value={draft.payeeId}
              onChange={(payeeId) => setDraft((d) => ({ ...d, payeeId }))}
            />
          </div>
        </div>
      </TableCell>
      <TableCell>
        <div className='flex min-w-36 flex-col gap-1'>
          <CategorySelect
            categories={lists.categories}
            value={draft.categoryId}
            onChange={(categoryId) =>
              setDraft((d) => ({
                ...d,
                categoryId,
                subcategoryId: reconcileSubcategory(lists.subcategories, categoryId, d.subcategoryId),
              }))
            }
          />
          <SubcategorySelect
            subcategories={lists.subcategories}
            categoryId={draft.categoryId}
            value={draft.subcategoryId}
            onChange={(subcategoryId) => setDraft((d) => ({ ...d, subcategoryId }))}
          />
        </div>
      </TableCell>
      <TableCell>
        <AccountSelect
          kind={draft.kind}
          accounts={lists.accounts}
          value={accountId}
          className='min-w-28'
          onChange={(next) => setDraft((d) => ({ ...d, accountId: next }))}
        />
      </TableCell>
      <TableCell>
        <TagMultiSelect
          compact
          className='min-w-24'
          budgetFileId={lists.budgetFileId ?? transaction?.budget_file ?? null}
          value={draft.tagIds}
          onChange={(tagIds) => setDraft((d) => ({ ...d, tagIds }))}
        />
      </TableCell>
      <TableCell>
        <Input
          ref={amountRef}
          type='number'
          min='0'
          step='0.01'
          placeholder='0.00'
          aria-label={t('addTransaction.amount')}
          className='w-24'
          value={draft.amount}
          onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))}
        />
      </TableCell>
      <TableCell>
        <div className='flex items-center gap-1'>
          <Button
            variant='ghost'
            size='icon'
            className='h-8 w-8'
            disabled={!canSave || saving}
            onClick={save}
            aria-label={t('common.save')}
          >
            <Check className='h-4 w-4 text-primary' />
          </Button>
          {transaction && (
            <Button
              variant='ghost'
              size='icon'
              className='h-8 w-8'
              onClick={onCancel}
              aria-label={t('common.cancel')}
            >
              <X className='h-4 w-4' />
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  )
}

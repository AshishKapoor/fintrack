import { Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Category, Subcategory } from '@/client/gen/pft'
import { CategorySelect, SubcategorySelect } from '@/components/category-fields'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { SplitLeg } from '@/lib/ledger'
import { reconcileSubcategory } from '@/lib/transaction-dimensions'

/**
 * One category (+ optional subcategory) and amount per split, an "Add split"
 * affordance, and a running "remaining to allocate" total against the
 * transaction's overall amount - the total is what the user actually typed
 * at the top of the dialog; this only decides how it's divided across
 * categories. The account is chosen once for the whole transaction: every
 * split is paid from (or into) the same account leg.
 */
export function SplitPostingsEditor({
  categories,
  subcategories,
  totalAmount,
  splits,
  onChange,
}: {
  categories: Category[]
  subcategories?: Subcategory[]
  totalAmount: string
  splits: SplitLeg[]
  onChange: (splits: SplitLeg[]) => void
}) {
  const { t } = useTranslation()
  const total = Math.abs(Number(totalAmount || 0))
  const allocated = splits.reduce((sum, split) => sum + Math.abs(Number(split.amount || 0)), 0)
  const remaining = Math.round((total - allocated) * 100) / 100

  const updateSplit = (index: number, patch: Partial<SplitLeg>) => {
    onChange(splits.map((split, i) => (i === index ? { ...split, ...patch } : split)))
  }

  const addSplit = () => {
    onChange([
      ...splits,
      { categoryId: 0, subcategoryId: null, amount: remaining > 0 ? remaining.toFixed(2) : '' },
    ])
  }

  const removeSplit = (index: number) => {
    onChange(splits.filter((_, i) => i !== index))
  }

  return (
    <div className='space-y-3'>
      {splits.map((split, index) => (
        <div
          key={index}
          className='grid grid-cols-[1fr_auto] items-center gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1fr_7rem_auto] sm:border-0 sm:p-0'
        >
          <CategorySelect
            categories={categories}
            value={split.categoryId || null}
            className='col-span-2 sm:col-span-1'
            onChange={(categoryId) =>
              updateSplit(index, {
                categoryId: categoryId ?? 0,
                subcategoryId: reconcileSubcategory(
                  subcategories,
                  categoryId,
                  split.subcategoryId ?? null,
                ),
              })
            }
          />
          <div className='col-span-2 sm:col-span-1'>
            <SubcategorySelect
              subcategories={subcategories}
              categoryId={split.categoryId || null}
              value={split.subcategoryId ?? null}
              onChange={(subcategoryId) => updateSplit(index, { subcategoryId })}
            />
          </div>
          <Input
            type='number'
            min='0'
            step='0.01'
            className='sm:w-28'
            placeholder='0.00'
            aria-label={t('addTransaction.amount')}
            value={split.amount}
            onChange={(e) => updateSplit(index, { amount: e.target.value })}
          />
          {splits.length > 1 ? (
            <Button
              type='button'
              variant='ghost'
              size='icon'
              className='h-9 w-9 shrink-0'
              onClick={() => removeSplit(index)}
              aria-label={t('transactions.removeSplit')}
            >
              <X className='h-4 w-4' />
            </Button>
          ) : (
            <span className='h-9 w-9' aria-hidden='true' />
          )}
        </div>
      ))}
      <div className='flex items-center justify-between'>
        <Button type='button' variant='outline' size='sm' onClick={addSplit}>
          <Plus className='mr-1 h-3 w-3' />
          {t('transactions.addSplit')}
        </Button>
        {splits.length > 1 && (
          <span
            className={cn(
              'text-sm tabular-nums',
              remaining !== 0 ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {t('transactions.splitRemaining', { amount: remaining.toFixed(2) })}
          </span>
        )}
      </div>
    </div>
  )
}

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { Category, Subcategory } from '@/client/gen/pft'
import {
  v1FinanceCategoriesDestroy,
  v1FinanceCategoriesPartialUpdate,
  v1FinanceSubcategoriesDestroy,
} from '@/client/gen/pft/v1/v1'
import { SearchableSelect } from '@/components/searchable-select'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

/**
 * Deleting a category or subcategory never deletes ledger history.
 *
 * Unused ones go straight away. A used one has to say where its
 * transactions go first - the API refuses (409) otherwise, see
 * CategoryViewSet.destroy / SubcategoryViewSet.destroy - so these dialogs
 * ask up front, using the `transaction_count` the list already carries,
 * rather than letting the user hit that wall.
 */
export function DeleteCategoryDialog({
  category,
  categories,
  subcategoryCount,
  onOpenChange,
  onDone,
}: {
  category: Category | null
  categories: Category[]
  subcategoryCount: number
  onOpenChange: (open: boolean) => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [targetId, setTargetId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const inUse = (category?.transaction_count ?? 0) > 0
  const targets = categories.filter(
    (candidate) =>
      category &&
      candidate.id !== category.id &&
      candidate.kind === category.kind &&
      !candidate.is_archived,
  )

  const close = () => {
    setTargetId(null)
    onOpenChange(false)
  }

  const remove = async () => {
    if (!category) return
    setBusy(true)
    try {
      await v1FinanceCategoriesDestroy(
        String(category.id),
        inUse && targetId ? { reassign_to: targetId } : undefined,
      )
      toast.success(
        inUse
          ? t('categories.deletedAndMoved', {
              name: category.name,
              target: targets.find((item) => item.id === targetId)?.name ?? '',
            })
          : t('categories.deleted'),
      )
      close()
      onDone()
    } catch {
      toast.error(t('categories.deleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  const archive = async () => {
    if (!category) return
    setBusy(true)
    try {
      await v1FinanceCategoriesPartialUpdate(String(category.id), { is_archived: true })
      toast.success(t('categories.archived', { name: category.name }))
      close()
      onDone()
    } catch {
      toast.error(t('categories.updateFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={!!category} onOpenChange={(open) => (open ? onOpenChange(true) : close())}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('categories.deleteTitle', { name: category?.name ?? '' })}</DialogTitle>
          <DialogDescription>
            {inUse
              ? t('categories.deleteInUse', { count: category?.transaction_count ?? 0 })
              : subcategoryCount > 0
                ? t('categories.deleteWithSubcategories', { count: subcategoryCount })
                : t('categories.deleteUnused')}
          </DialogDescription>
        </DialogHeader>
        {inUse && (
          <div className='grid gap-2 py-2'>
            <Label htmlFor='reassign-category'>{t('categories.moveTransactionsTo')}</Label>
            <SearchableSelect
              id='reassign-category'
              value={targetId}
              onChange={setTargetId}
              ariaLabel={t('categories.moveTransactionsTo')}
              placeholder={t('categories.chooseCategory')}
              emptyText={t('categories.noSameKindCategory')}
              options={targets.map((item) => ({ value: item.id, label: item.name }))}
            />
            <p className='text-xs text-muted-foreground'>{t('categories.moveHint')}</p>
          </div>
        )}
        <DialogFooter className='gap-2 sm:gap-0'>
          <Button variant='outline' onClick={close}>
            {t('common.cancel')}
          </Button>
          {inUse && (
            <Button variant='secondary' onClick={() => void archive()} disabled={busy}>
              {t('categories.archiveInstead')}
            </Button>
          )}
          <Button
            variant='destructive'
            onClick={() => void remove()}
            disabled={busy || (inUse && !targetId)}
          >
            {inUse ? t('categories.moveAndDelete') : t('categories.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function DeleteSubcategoryDialog({
  subcategory,
  siblings,
  onOpenChange,
  onDone,
}: {
  subcategory: Subcategory | null
  siblings: Subcategory[]
  onOpenChange: (open: boolean) => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'detach' | 'move'>('detach')
  const [targetId, setTargetId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const inUse = (subcategory?.transaction_count ?? 0) > 0
  const targets = siblings.filter(
    (sibling) => subcategory && sibling.id !== subcategory.id && !sibling.is_archived,
  )

  const close = () => {
    setMode('detach')
    setTargetId(null)
    onOpenChange(false)
  }

  const remove = async () => {
    if (!subcategory) return
    setBusy(true)
    try {
      const params = !inUse
        ? undefined
        : mode === 'move' && targetId
          ? { reassign_to: targetId }
          : { detach: true }
      await v1FinanceSubcategoriesDestroy(String(subcategory.id), params)
      toast.success(t('categories.subcategoryDeleted', { name: subcategory.name }))
      close()
      onDone()
    } catch {
      toast.error(t('categories.deleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={!!subcategory} onOpenChange={(open) => (open ? onOpenChange(true) : close())}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            {t('categories.deleteTitle', { name: subcategory?.name ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {inUse
              ? t('categories.subcategoryInUse', { count: subcategory?.transaction_count ?? 0 })
              : t('categories.deleteUnused')}
          </DialogDescription>
        </DialogHeader>
        {inUse && (
          <RadioGroup
            value={mode}
            onValueChange={(value) => setMode(value as 'detach' | 'move')}
            className='grid gap-3 py-2'
          >
            <div className='flex items-start gap-2'>
              <RadioGroupItem value='detach' id='subcategory-detach' className='mt-0.5' />
              <Label htmlFor='subcategory-detach' className='font-normal leading-snug'>
                {t('categories.keepInParent', { parent: subcategory?.category_name ?? '' })}
              </Label>
            </div>
            <div className='flex items-start gap-2'>
              <RadioGroupItem
                value='move'
                id='subcategory-move'
                className='mt-0.5'
                disabled={targets.length === 0}
              />
              <div className='grid flex-1 gap-2'>
                <Label htmlFor='subcategory-move' className='font-normal leading-snug'>
                  {t('categories.moveToSibling')}
                </Label>
                {mode === 'move' && (
                  <SearchableSelect
                    value={targetId}
                    onChange={setTargetId}
                    ariaLabel={t('categories.moveToSibling')}
                    placeholder={t('categories.chooseSubcategory')}
                    options={targets.map((item) => ({ value: item.id, label: item.name }))}
                  />
                )}
              </div>
            </div>
          </RadioGroup>
        )}
        <DialogFooter>
          <Button variant='outline' onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button
            variant='destructive'
            onClick={() => void remove()}
            disabled={busy || (inUse && mode === 'move' && !targetId)}
          >
            {t('categories.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

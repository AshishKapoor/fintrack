import { useTranslation } from 'react-i18next'

import type { Category, Subcategory } from '@/client/gen/pft'
import { SearchableSelect } from '@/components/searchable-select'
import { Label } from '@/components/ui/label'
import { reconcileSubcategory, subcategoriesFor } from '@/lib/transaction-dimensions'
import { cn } from '@/lib/utils'

/**
 * Category, then its subcategory - the pair every entry form shows.
 *
 * The subcategory picker is disabled until a category is chosen, offers only
 * that category's subcategories, and is optional ("No subcategory"). When the
 * category changes, a subcategory that does not belong to the new one is
 * cleared in the same update, so the form can never hold an invalid pair.
 */
export function CategorySelect({
  id,
  categories,
  value,
  onChange,
  className,
  emptyText,
}: {
  id?: string
  categories: Category[]
  value: number | null
  onChange: (categoryId: number | null) => void
  className?: string
  emptyText?: string
}) {
  const { t } = useTranslation()
  return (
    <SearchableSelect
      id={id}
      value={value}
      onChange={onChange}
      // The label existing e2e selectors and screen readers already know.
      ariaLabel={t('quickAdd.category')}
      placeholder={t('addTransaction.categoryPlaceholder')}
      searchPlaceholder={t('dimensions.categorySearch')}
      emptyText={emptyText}
      className={className}
      options={categories.map((category) => ({ value: category.id, label: category.name }))}
    />
  )
}

export function SubcategorySelect({
  id,
  subcategories,
  categoryId,
  value,
  onChange,
  className,
}: {
  id?: string
  subcategories: Subcategory[] | undefined
  categoryId: number | null
  value: number | null
  onChange: (subcategoryId: number | null) => void
  className?: string
}) {
  const { t } = useTranslation()
  const options = subcategoriesFor(subcategories, categoryId, value)
  const disabled = !categoryId
  return (
    <SearchableSelect
      id={id}
      value={value}
      onChange={onChange}
      ariaLabel={t('dimensions.subcategory')}
      placeholder={
        disabled
          ? t('dimensions.subcategoryPickCategoryFirst')
          : options.length === 0
            ? t('dimensions.subcategoryNoneDefined')
            : t('dimensions.subcategoryPlaceholder')
      }
      searchPlaceholder={t('dimensions.subcategorySearch')}
      clearLabel={t('dimensions.noSubcategory')}
      disabled={disabled}
      className={className}
      options={options.map((sub) => ({ value: sub.id, label: sub.name }))}
    />
  )
}

export function CategorySubcategoryFields({
  categories,
  subcategories,
  categoryId,
  subcategoryId,
  onChange,
  idPrefix = '',
  categoryEmptyText,
  className,
}: {
  categories: Category[]
  subcategories: Subcategory[] | undefined
  categoryId: number | null
  subcategoryId: number | null
  onChange: (next: { categoryId: number | null; subcategoryId: number | null }) => void
  /** '' gives the ids `category` / `subcategory`; 'quick-add-' gives `quick-add-category`... */
  idPrefix?: string
  categoryEmptyText?: string
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2', className)}>
      <div className='grid gap-2'>
        <Label htmlFor={`${idPrefix}category`}>{t('addTransaction.category')}</Label>
        <CategorySelect
          id={`${idPrefix}category`}
          categories={categories}
          value={categoryId}
          emptyText={categoryEmptyText}
          onChange={(nextCategory) =>
            onChange({
              categoryId: nextCategory,
              subcategoryId: reconcileSubcategory(subcategories, nextCategory, subcategoryId),
            })
          }
        />
      </div>
      <div className='grid gap-2'>
        <Label htmlFor={`${idPrefix}subcategory`}>
          {t('dimensions.subcategory')}{' '}
          <span className='font-normal text-muted-foreground'>{t('dimensions.optional')}</span>
        </Label>
        <SubcategorySelect
          id={`${idPrefix}subcategory`}
          subcategories={subcategories}
          categoryId={categoryId}
          value={subcategoryId}
          onChange={(nextSub) => onChange({ categoryId, subcategoryId: nextSub })}
        />
      </div>
    </div>
  )
}

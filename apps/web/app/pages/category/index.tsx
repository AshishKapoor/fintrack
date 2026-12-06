'use client'

import { useAllCategories, useAllSubcategories, useInvalidateDimensions } from '@/lib/finance-lists'

import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRight,
  CornerDownRight,
  Edit,
  FolderIcon,
  Plus,
  Trash,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import Typography from '@/components/ui/typography'
import type { Category, Subcategory } from '@/client/gen/pft'
import {
  v1FinanceCategoriesCreate,
  v1FinanceCategoriesUpdate,
  v1FinanceSubcategoriesCreate,
  v1FinanceSubcategoriesPartialUpdate,
} from '@/client/gen/pft/v1/v1'
import { getDefaultBudgetFileId } from '@/lib/finance-client'
import { subcategoriesFor } from '@/lib/transaction-dimensions'
import { cn } from '@/lib/utils'
import { AnimateSpinner } from '@/components/spinner'
import { LoadError } from '@/components/load-error'
import { EmptyPlaceholder } from '@/components/ui/empty-placeholder'
import {
  DeleteCategoryDialog,
  DeleteSubcategoryDialog,
} from '@/components/category-delete-dialogs'
import { toast } from 'sonner'

type Kind = 'income' | 'expense'

/** A subcategory being created (no id yet) or renamed. */
interface SubcategoryDraft {
  id: number | null
  category: Category
  name: string
}

export default function CategoriesPage() {
  const { t } = useTranslation()
  const [showAddCategory, setShowAddCategory] = useState(false)
  const [categoryType, setCategoryType] = useState<Kind>('expense')
  const [categoryName, setCategoryName] = useState('')
  const [editingCategory, setEditingCategory] = useState<{
    id: number
    name: string
    type: Kind
  } | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [subcategoryDraft, setSubcategoryDraft] = useState<SubcategoryDraft | null>(null)
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(null)
  const [deletingSubcategory, setDeletingSubcategory] = useState<Subcategory | null>(null)

  const {
    data: categories,
    isLoading,
    error: categoriesError,
    mutate: refreshCategories,
  } = useAllCategories()
  const { data: subcategories } = useAllSubcategories()
  const refreshDimensions = useInvalidateDimensions()

  const activeCategories = (categories ?? []).filter((category) => !category.is_archived)

  const toggle = (categoryId: number) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(categoryId)) next.delete(categoryId)
      else next.add(categoryId)
      return next
    })

  const handleCreateCategory = async () => {
    try {
      await v1FinanceCategoriesCreate({
        budget_file: await getDefaultBudgetFileId(),
        name: categoryName,
        kind: categoryType,
      })
      toast.success(t('categories.created'))
      setShowAddCategory(false)
      setCategoryName('')
      refreshCategories()
    } catch (err) {
      console.error('Failed to create category:', err)
      toast.error(t('categories.createFailed'))
    }
  }

  const handleUpdateCategory = async () => {
    if (!editingCategory) return

    try {
      await v1FinanceCategoriesUpdate(editingCategory.id.toString(), {
        budget_file: await getDefaultBudgetFileId(),
        name: editingCategory.name,
        kind: editingCategory.type,
      })
      toast.success(t('categories.updated'))
      setEditingCategory(null)
      refreshCategories()
    } catch (err) {
      console.error('Failed to update category:', err)
      toast.error(t('categories.updateFailed'))
    }
  }

  const handleSaveSubcategory = async () => {
    if (!subcategoryDraft) return
    const name = subcategoryDraft.name.trim()
    if (!name) return
    try {
      if (subcategoryDraft.id === null) {
        await v1FinanceSubcategoriesCreate({
          category: subcategoryDraft.category.id,
          name,
        } as never)
        toast.success(t('categories.subcategoryCreated', { name }))
        setExpanded((current) => new Set(current).add(subcategoryDraft.category.id))
      } else {
        await v1FinanceSubcategoriesPartialUpdate(String(subcategoryDraft.id), { name })
        toast.success(t('categories.subcategoryRenamed', { name }))
      }
      setSubcategoryDraft(null)
      await refreshDimensions()
    } catch {
      // httpPFTClient already toasted the server's reason (a duplicate name).
    }
  }

  if (isLoading) {
    return <AnimateSpinner size={64} />
  }

  if (categoriesError && !categories) {
    return (
      <div className='space-y-4 p-6'>
        <Typography variant='h2' as='h1'>
          {t('categories.title')}
        </Typography>
        <LoadError what={t('loadError.categories')} onRetry={() => void refreshCategories()} />
      </div>
    )
  }

  const addCategoryDialog = (
    <Dialog open={showAddCategory} onOpenChange={setShowAddCategory}>
      <DialogContent className='sm:max-w-[425px]'>
        <DialogHeader>
          <DialogTitle>{t('categories.dialogTitle')}</DialogTitle>
          <DialogDescription>{t('categories.dialogDescription')}</DialogDescription>
        </DialogHeader>
        <div className='grid gap-4 py-4'>
          <div className='grid gap-2'>
            <Label htmlFor='category-type'>{t('categories.categoryType')}</Label>
            <RadioGroup
              id='category-type'
              value={categoryType}
              onValueChange={(value) => setCategoryType(value as Kind)}
              className='flex'
            >
              <div className='flex items-center space-x-2'>
                <RadioGroupItem value='expense' id='expense-type' />
                <Label htmlFor='expense-type' className='cursor-pointer'>
                  {t('categories.expense')}
                </Label>
              </div>
              <div className='flex items-center space-x-2 ml-4'>
                <RadioGroupItem value='income' id='income-type' />
                <Label htmlFor='income-type' className='cursor-pointer'>
                  {t('categories.income')}
                </Label>
              </div>
            </RadioGroup>
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='name'>{t('categories.categoryName')}</Label>
            <Input
              id='name'
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value)}
              placeholder={t('categories.namePlaceholder')}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant='outline' onClick={() => setShowAddCategory(false)}>
            {t('common.cancel')}
          </Button>
          <Button type='submit' onClick={handleCreateCategory} disabled={!categoryName.trim()}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  if (!activeCategories.length) {
    return (
      <div className='p-6'>
        <EmptyPlaceholder
          icon={<FolderIcon className='w-12 h-12' />}
          title={t('categories.emptyTitle')}
          description={t('categories.emptyDescription')}
          action={
            <Button onClick={() => setShowAddCategory(true)}>
              <Plus className='mr-2 h-4 w-4' /> {t('categories.createCategory')}
            </Button>
          }
        />
        {addCategoryDialog}
      </div>
    )
  }

  const renderCard = (kind: Kind) => {
    const rows = activeCategories.filter((category) => (category.kind ?? 'expense') === kind)
    const Icon = kind === 'expense' ? ArrowDownIcon : ArrowUpIcon
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            {kind === 'expense' ? t('categories.expenseTitle') : t('categories.incomeTitle')}
          </CardTitle>
          <CardDescription>
            {kind === 'expense'
              ? t('categories.expenseDescription')
              : t('categories.incomeDescription')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('categories.name')}</TableHead>
                <TableHead className='w-24 text-right'>{t('categories.transactions')}</TableHead>
                <TableHead className='w-[132px]'>
                  <span className='sr-only'>{t('categories.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((category) => {
                const children = subcategoriesFor(subcategories, category.id)
                const isOpen = expanded.has(category.id)
                return (
                  <Fragment key={category.id}>
                    <TableRow>
                      <TableCell className='font-medium'>
                        <div className='flex items-center gap-1'>
                          <Button
                            variant='ghost'
                            size='icon'
                            className='h-7 w-7 shrink-0'
                            aria-expanded={isOpen}
                            aria-label={t('categories.toggleSubcategories', {
                              name: category.name,
                            })}
                            onClick={() => toggle(category.id)}
                          >
                            <ChevronRight
                              className={cn('h-4 w-4 transition-transform', isOpen && 'rotate-90')}
                            />
                          </Button>
                          <Icon
                            className={cn(
                              'mr-1 h-4 w-4 shrink-0',
                              kind === 'expense' ? 'text-expense' : 'text-income',
                            )}
                          />
                          <span className='truncate'>{category.name}</span>
                          {children.length > 0 && (
                            <span className='ml-1 hidden text-xs font-normal text-muted-foreground sm:inline'>
                              {t('categories.subcategoryCount', { count: children.length })}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className='text-right tabular-nums text-muted-foreground'>
                        {category.transaction_count ? (
                          <Link
                            to={`/transactions?category=${category.id}`}
                            className='underline-offset-4 hover:underline'
                          >
                            {category.transaction_count}
                          </Link>
                        ) : (
                          0
                        )}
                      </TableCell>
                      <TableCell>
                        <div className='flex justify-end gap-1'>
                          <Button
                            variant='ghost'
                            size='icon'
                            className='h-8 w-8'
                            onClick={() =>
                              setSubcategoryDraft({ id: null, category, name: '' })
                            }
                          >
                            <Plus className='h-4 w-4' />
                            <span className='sr-only'>
                              {t('categories.addSubcategoryTo', { name: category.name })}
                            </span>
                          </Button>
                          <Button
                            variant='ghost'
                            size='icon'
                            className='h-8 w-8'
                            onClick={() =>
                              setEditingCategory({
                                id: category.id,
                                name: category.name,
                                type: (category.kind ?? 'expense') as Kind,
                              })
                            }
                          >
                            <Edit className='h-4 w-4' />
                            <span className='sr-only'>{t('categories.edit')}</span>
                          </Button>
                          <Button
                            variant='ghost'
                            size='icon'
                            className='h-8 w-8'
                            onClick={() => setDeletingCategory(category)}
                          >
                            <Trash className='h-4 w-4' />
                            <span className='sr-only'>{t('categories.delete')}</span>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                    {isOpen &&
                      (children.length === 0 ? (
                        <TableRow className='bg-muted/30 hover:bg-muted/30'>
                          <TableCell colSpan={3} className='pl-12 text-sm text-muted-foreground'>
                            {t('categories.noSubcategories')}{' '}
                            <Button
                              variant='link'
                              className='h-auto p-0'
                              onClick={() =>
                                setSubcategoryDraft({ id: null, category, name: '' })
                              }
                            >
                              {t('categories.addSubcategory')}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ) : (
                        children.map((sub) => (
                          <TableRow key={`sub-${sub.id}`} className='bg-muted/30'>
                            <TableCell>
                              <div className='flex items-center gap-2 pl-8 text-sm'>
                                <CornerDownRight
                                  className='h-3.5 w-3.5 shrink-0 text-muted-foreground'
                                  aria-hidden='true'
                                />
                                <span className='truncate'>{sub.name}</span>
                              </div>
                            </TableCell>
                            <TableCell className='text-right text-sm tabular-nums text-muted-foreground'>
                              {sub.transaction_count ? (
                                <Link
                                  to={`/transactions?category=${category.id}&subcategory=${sub.id}`}
                                  className='underline-offset-4 hover:underline'
                                >
                                  {sub.transaction_count}
                                </Link>
                              ) : (
                                0
                              )}
                            </TableCell>
                            <TableCell>
                              <div className='flex justify-end gap-1'>
                                <Button
                                  variant='ghost'
                                  size='icon'
                                  className='h-8 w-8'
                                  onClick={() =>
                                    setSubcategoryDraft({ id: sub.id, category, name: sub.name })
                                  }
                                >
                                  <Edit className='h-4 w-4' />
                                  <span className='sr-only'>
                                    {t('categories.renameSubcategory', { name: sub.name })}
                                  </span>
                                </Button>
                                <Button
                                  variant='ghost'
                                  size='icon'
                                  className='h-8 w-8'
                                  onClick={() => setDeletingSubcategory(sub)}
                                >
                                  <Trash className='h-4 w-4' />
                                  <span className='sr-only'>
                                    {t('categories.deleteSubcategory', { name: sub.name })}
                                  </span>
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))
                      ))}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className='space-y-6 p-4 sm:p-6'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <Typography variant='h2' as='h1'>{t('categories.title')}</Typography>
        <div className='flex flex-wrap gap-2'>
          <Button variant='outline' asChild>
            <Link to='/tags'>{t('categories.manageTags')}</Link>
          </Button>
          <Button onClick={() => setShowAddCategory(true)}>{t('categories.addCategory')}</Button>
        </div>
      </div>

      <div className='grid gap-6 lg:grid-cols-2'>
        {renderCard('expense')}
        {renderCard('income')}
      </div>

      {addCategoryDialog}

      {/* Edit Category Dialog */}
      <Dialog open={!!editingCategory} onOpenChange={(open) => !open && setEditingCategory(null)}>
        <DialogContent className='sm:max-w-[425px]'>
          <DialogHeader>
            <DialogTitle>{t('categories.editTitle')}</DialogTitle>
            <DialogDescription>{t('categories.editDescription')}</DialogDescription>
          </DialogHeader>
          <div className='grid gap-4 py-4'>
            <div className='grid gap-2'>
              <Label htmlFor='edit-category-type'>{t('categories.categoryType')}</Label>
              <RadioGroup
                id='edit-category-type'
                value={editingCategory?.type}
                onValueChange={(value) =>
                  setEditingCategory((prev) => (prev ? { ...prev, type: value as Kind } : null))
                }
                className='flex'
              >
                <div className='flex items-center space-x-2'>
                  <RadioGroupItem value='expense' id='edit-expense-type' />
                  <Label htmlFor='edit-expense-type' className='cursor-pointer'>
                    {t('categories.expense')}
                  </Label>
                </div>
                <div className='flex items-center space-x-2 ml-4'>
                  <RadioGroupItem value='income' id='edit-income-type' />
                  <Label htmlFor='edit-income-type' className='cursor-pointer'>
                    {t('categories.income')}
                  </Label>
                </div>
              </RadioGroup>
            </div>
            <div className='grid gap-2'>
              <Label htmlFor='edit-name'>{t('categories.categoryName')}</Label>
              <Input
                id='edit-name'
                value={editingCategory?.name || ''}
                onChange={(e) =>
                  setEditingCategory((prev) => (prev ? { ...prev, name: e.target.value } : null))
                }
                placeholder={t('categories.namePlaceholder')}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setEditingCategory(null)}>
              {t('common.cancel')}
            </Button>
            <Button type='submit' onClick={handleUpdateCategory}>
              {t('categories.updateCategory')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / rename subcategory */}
      <Dialog
        open={!!subcategoryDraft}
        onOpenChange={(open) => !open && setSubcategoryDraft(null)}
      >
        <DialogContent className='sm:max-w-[425px]'>
          <DialogHeader>
            <DialogTitle>
              {subcategoryDraft?.id === null
                ? t('categories.addSubcategoryTitle', {
                    name: subcategoryDraft?.category.name ?? '',
                  })
                : t('categories.renameSubcategoryTitle')}
            </DialogTitle>
            <DialogDescription>{t('categories.subcategoryDescription')}</DialogDescription>
          </DialogHeader>
          <form
            className='grid gap-2 py-4'
            onSubmit={(event) => {
              event.preventDefault()
              void handleSaveSubcategory()
            }}
          >
            <Label htmlFor='subcategory-name'>{t('categories.subcategoryName')}</Label>
            <Input
              id='subcategory-name'
              autoFocus
              value={subcategoryDraft?.name ?? ''}
              placeholder={t('categories.subcategoryPlaceholder')}
              onChange={(e) =>
                setSubcategoryDraft((prev) => (prev ? { ...prev, name: e.target.value } : null))
              }
            />
          </form>
          <DialogFooter>
            <Button variant='outline' onClick={() => setSubcategoryDraft(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              type='submit'
              onClick={() => void handleSaveSubcategory()}
              disabled={!subcategoryDraft?.name.trim()}
            >
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DeleteCategoryDialog
        category={deletingCategory}
        categories={activeCategories}
        subcategoryCount={
          deletingCategory ? subcategoriesFor(subcategories, deletingCategory.id).length : 0
        }
        onOpenChange={(open) => !open && setDeletingCategory(null)}
        onDone={() => void refreshDimensions()}
      />
      <DeleteSubcategoryDialog
        subcategory={deletingSubcategory}
        siblings={
          deletingSubcategory ? subcategoriesFor(subcategories, deletingSubcategory.category) : []
        }
        onOpenChange={(open) => !open && setDeletingSubcategory(null)}
        onDone={() => void refreshDimensions()}
      />
    </div>
  )
}

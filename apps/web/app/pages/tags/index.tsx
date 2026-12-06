'use client'

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { BarChart3, Edit, ListFilter, Plus, Search, Tags, Trash } from 'lucide-react'
import { toast } from 'sonner'

import type { Tag } from '@/client/gen/pft'
import {
  v1FinanceTagsCreate,
  v1FinanceTagsDestroy,
  v1FinanceTagsPartialUpdate,
} from '@/client/gen/pft/v1/v1'
import { LoadError } from '@/components/load-error'
import { AnimateSpinner } from '@/components/spinner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { EmptyPlaceholder } from '@/components/ui/empty-placeholder'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import Typography from '@/components/ui/typography'
import { getDefaultBudgetFileId } from '@/lib/finance-client'
import { useAllTags } from '@/lib/finance-lists'

/** A tag (a trip, a renovation) is usually wanted over its whole life. */
const ALL_TIME_START = '2000-01-01'

/**
 * Tags: labels that cut across categories - "Goa Trip 2026" on the petrol,
 * the hotel and the dinners alike. A tag belongs to a whole transaction
 * (splits keep their category breakdown), so deleting one only removes the
 * label: no amount, category or balance changes.
 */
export default function TagsPage() {
  const { t } = useTranslation()
  const { data: tags, isLoading, error, mutate } = useAllTags()
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<{ id: number | null; name: string } | null>(null)
  const [deleting, setDeleting] = useState<Tag | null>(null)
  const [busy, setBusy] = useState(false)

  const query = search.trim().toLowerCase()
  const visible = (tags ?? [])
    .filter((tag) => tag.name.toLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name))

  const save = async () => {
    if (!draft) return
    const name = draft.name.trim()
    if (!name) return
    setBusy(true)
    try {
      if (draft.id === null) {
        await v1FinanceTagsCreate({ budget_file: await getDefaultBudgetFileId(), name } as never)
        toast.success(t('tagsPage.created', { name }))
      } else {
        await v1FinanceTagsPartialUpdate(String(draft.id), { name })
        toast.success(t('tagsPage.renamed', { name }))
      }
      setDraft(null)
      await mutate()
    } catch {
      // httpPFTClient has already toasted the reason (e.g. a duplicate name).
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!deleting) return
    setBusy(true)
    try {
      await v1FinanceTagsDestroy(String(deleting.id))
      toast.success(t('tagsPage.deleted', { name: deleting.name }))
      setDeleting(null)
      await mutate()
    } catch {
      toast.error(t('tagsPage.deleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (isLoading) return <AnimateSpinner size={64} />

  if (error && !tags) {
    return (
      <div className='space-y-4 p-6'>
        <Typography variant='h2' as='h1'>
          {t('tagsPage.title')}
        </Typography>
        <LoadError what={t('tagsPage.title')} onRetry={() => void mutate()} />
      </div>
    )
  }

  return (
    <div className='space-y-6 p-4 sm:p-6'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <Typography variant='h2' as='h1'>
          {t('tagsPage.title')}
        </Typography>
        <Button onClick={() => setDraft({ id: null, name: '' })}>
          <Plus className='mr-2 h-4 w-4' />
          {t('tagsPage.add')}
        </Button>
      </div>

      {(tags ?? []).length === 0 ? (
        <EmptyPlaceholder
          icon={<Tags className='h-12 w-12' />}
          title={t('tagsPage.emptyTitle')}
          description={t('tagsPage.emptyDescription')}
          action={
            <Button onClick={() => setDraft({ id: null, name: '' })}>
              <Plus className='mr-2 h-4 w-4' />
              {t('tagsPage.add')}
            </Button>
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t('tagsPage.listTitle')}</CardTitle>
            <CardDescription>{t('tagsPage.listDescription')}</CardDescription>
          </CardHeader>
          <CardContent className='space-y-4'>
            <div className='relative'>
              <Search className='pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
              <Input
                type='search'
                aria-label={t('tagsPage.search')}
                placeholder={t('tagsPage.search')}
                className='pl-8'
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('tagsPage.name')}</TableHead>
                  <TableHead className='w-28 text-right'>{t('tagsPage.transactions')}</TableHead>
                  <TableHead className='w-[176px]'>
                    <span className='sr-only'>{t('categories.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className='text-center text-muted-foreground'>
                      {t('tagsPage.noMatch')}
                    </TableCell>
                  </TableRow>
                ) : (
                  visible.map((tag) => (
                    <TableRow key={tag.id}>
                      <TableCell className='font-medium'>{tag.name}</TableCell>
                      <TableCell className='text-right tabular-nums text-muted-foreground'>
                        {tag.transaction_count}
                      </TableCell>
                      <TableCell>
                        <div className='flex justify-end gap-1'>
                          <Button variant='ghost' size='icon' className='h-8 w-8' asChild>
                            <Link to={`/transactions?tags=${tag.id}`}>
                              <ListFilter className='h-4 w-4' />
                              <span className='sr-only'>
                                {t('tagsPage.viewTransactions', { name: tag.name })}
                              </span>
                            </Link>
                          </Button>
                          <Button variant='ghost' size='icon' className='h-8 w-8' asChild>
                            <Link to={`/reports?type=tag_spending&tags=${tag.id}&start_date=${ALL_TIME_START}`}>
                              <BarChart3 className='h-4 w-4' />
                              <span className='sr-only'>
                                {t('tagsPage.viewReport', { name: tag.name })}
                              </span>
                            </Link>
                          </Button>
                          <Button
                            variant='ghost'
                            size='icon'
                            className='h-8 w-8'
                            onClick={() => setDraft({ id: tag.id, name: tag.name })}
                          >
                            <Edit className='h-4 w-4' />
                            <span className='sr-only'>
                              {t('tagsPage.rename', { name: tag.name })}
                            </span>
                          </Button>
                          <Button
                            variant='ghost'
                            size='icon'
                            className='h-8 w-8'
                            onClick={() => setDeleting(tag)}
                          >
                            <Trash className='h-4 w-4' />
                            <span className='sr-only'>
                              {t('tagsPage.delete', { name: tag.name })}
                            </span>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!draft} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className='sm:max-w-[425px]'>
          <DialogHeader>
            <DialogTitle>
              {draft?.id === null ? t('tagsPage.addTitle') : t('tagsPage.renameTitle')}
            </DialogTitle>
            <DialogDescription>{t('tagsPage.dialogDescription')}</DialogDescription>
          </DialogHeader>
          <form
            className='grid gap-2 py-4'
            onSubmit={(event) => {
              event.preventDefault()
              void save()
            }}
          >
            <Label htmlFor='tag-name'>{t('tagsPage.name')}</Label>
            <Input
              id='tag-name'
              autoFocus
              value={draft?.name ?? ''}
              placeholder={t('tagsPage.namePlaceholder')}
              onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : null))}
            />
          </form>
          <DialogFooter>
            <Button variant='outline' onClick={() => setDraft(null)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => void save()} disabled={busy || !draft?.name.trim()}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('tagsPage.deleteTitle', { name: deleting?.name ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('tagsPage.deleteDescription', { count: deleting?.transaction_count ?? 0 })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                void remove()
              }}
              disabled={busy}
            >
              {t('tagsPage.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

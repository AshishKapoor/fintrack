import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Plus, Tags, X } from 'lucide-react'

import type { Tag } from '@/client/gen/pft'
import { v1FinanceTagsCreate } from '@/client/gen/pft/v1/v1'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAllTags } from '@/lib/finance-lists'
import { toggleId } from '@/lib/transaction-dimensions'
import { cn } from '@/lib/utils'

/**
 * Pick any number of tags ("Goa Trip 2026", "Office Expenses") for a
 * transaction. Selected tags show as removable chips; the popover searches
 * the budget file's tags and, like PayeeCombobox, offers to create the one
 * you typed when it does not exist yet.
 *
 * Tags belong to the whole transaction, not to one split leg - a split
 * hotel-and-dinner bill tagged for a trip keeps both of its categories.
 */
export function TagMultiSelect({
  id,
  budgetFileId,
  value,
  onChange,
  className,
  compact = false,
  allowCreate = true,
}: {
  id?: string
  budgetFileId: number | null
  value: number[]
  onChange: (tagIds: number[]) => void
  className?: string
  /** Register row: a smaller trigger that shows a count instead of chips. */
  compact?: boolean
  allowCreate?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const { data: tags, mutate } = useAllTags()

  const scoped = (tags ?? []).filter((tag) => !budgetFileId || tag.budget_file === budgetFileId)
  const selected = value
    .map((tagId) => scoped.find((tag) => tag.id === tagId))
    .filter((tag): tag is Tag => Boolean(tag))
  const query = search.trim()
  const filtered = scoped.filter((tag) => tag.name.toLowerCase().includes(query.toLowerCase()))
  const exactMatch = scoped.some((tag) => tag.name.toLowerCase() === query.toLowerCase())
  const canCreate = allowCreate && Boolean(query && !exactMatch && budgetFileId)

  const createAndSelect = async () => {
    if (!query || !budgetFileId || creating) return
    setCreating(true)
    try {
      const created = await v1FinanceTagsCreate({ budget_file: budgetFileId, name: query } as never)
      await mutate([...(tags ?? []), created], { revalidate: false })
      onChange([...value, created.id])
      setSearch('')
    } catch {
      // httpPFTClient has already toasted the reason (e.g. a duplicate name).
    } finally {
      setCreating(false)
    }
  }

  const remove = (tagId: number) => onChange(value.filter((id) => id !== tagId))

  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setSearch('')
        }}
      >
        <PopoverTrigger asChild>
          <Button
            id={id}
            type='button'
            variant='outline'
            role='combobox'
            aria-expanded={open}
            aria-label={t('dimensions.tags')}
            size={compact ? 'sm' : 'default'}
            className='w-full justify-between font-normal'
          >
            <span
              className={cn('flex min-w-0 items-center gap-2 truncate', !selected.length && 'text-muted-foreground')}
            >
              <Tags className='h-4 w-4 shrink-0' aria-hidden='true' />
              {selected.length === 0
                ? t('dimensions.tagsPlaceholder')
                : compact
                  ? t('dimensions.tagCount', { count: selected.length })
                  : t('dimensions.tagsAdd')}
            </span>
            <Plus className='ml-2 h-4 w-4 shrink-0 opacity-50' aria-hidden='true' />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className='w-[--radix-popover-trigger-width] min-w-56 p-0'
          align='start'
          onKeyDown={(event) => event.stopPropagation()}
        >
          <Command shouldFilter={false}>
            <CommandInput
              placeholder={t('dimensions.tagsSearch')}
              value={search}
              onValueChange={setSearch}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && canCreate && filtered.length === 0) {
                  event.preventDefault()
                  void createAndSelect()
                }
              }}
            />
            <CommandList>
              {filtered.length === 0 && !canCreate && (
                <CommandEmpty>
                  {scoped.length === 0 ? t('dimensions.noTagsYet') : t('commandMenu.noResults')}
                </CommandEmpty>
              )}
              <CommandGroup>
                {filtered.map((tag) => {
                  const checked = value.includes(tag.id)
                  return (
                    <CommandItem
                      key={tag.id}
                      value={String(tag.id)}
                      aria-selected={checked}
                      onSelect={() => onChange(toggleId(value, tag.id))}
                    >
                      <Check
                        className={cn('mr-2 h-4 w-4', checked ? 'opacity-100' : 'opacity-0')}
                      />
                      {tag.name}
                    </CommandItem>
                  )
                })}
                {canCreate && (
                  <CommandItem
                    value={`__create__${query}`}
                    onSelect={() => void createAndSelect()}
                    disabled={creating}
                  >
                    <Plus className='mr-2 h-4 w-4' />
                    {t('dimensions.tagCreate', { name: query })}
                  </CommandItem>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {!compact && selected.length > 0 && (
        <ul className='flex flex-wrap gap-1.5' aria-label={t('dimensions.selectedTags')}>
          {selected.map((tag) => (
            <li key={tag.id}>
              <Badge variant='secondary' className='gap-1 pr-1'>
                {tag.name}
                <button
                  type='button'
                  onClick={() => remove(tag.id)}
                  className='rounded-sm p-0.5 hover:bg-background/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                  aria-label={t('dimensions.tagRemove', { name: tag.name })}
                >
                  <X className='h-3 w-3' aria-hidden='true' />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Read-only chips for a register row or report. */
export function TagChips({ names, className }: { names: string[]; className?: string }) {
  if (!names.length) return null
  return (
    <span className={cn('flex flex-wrap gap-1', className)}>
      {names.map((name) => (
        <Badge key={name} variant='outline' className='font-normal'>
          {name}
        </Badge>
      ))}
    </span>
  )
}

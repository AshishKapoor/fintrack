import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronsUpDown } from 'lucide-react'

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
import { cn } from '@/lib/utils'

export interface SearchableOption {
  value: number
  label: string
  /** Secondary text under the label - an account's type and currency, say. */
  description?: string
  /** Extra text matched by search but not shown (e.g. a parent's name). */
  keywords?: string
}

/**
 * A single-choice picker with type-to-search: the same Popover + Command
 * pattern as PayeeCombobox, generalised for the transaction forms' category,
 * subcategory and account fields.
 *
 * The trigger is a `role="combobox"` button carrying the given `id` and
 * `aria-label`, so a `<Label htmlFor>` still points at it and existing
 * selectors (`#category`, `combobox "Category"`) keep working; each choice is
 * a `role="option"` row.
 */
export function SearchableSelect({
  id,
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  searchPlaceholder,
  emptyText,
  disabled = false,
  clearLabel,
  className,
  renderValue,
}: {
  id?: string
  value: number | null
  options: SearchableOption[]
  onChange: (value: number | null) => void
  placeholder: string
  ariaLabel: string
  searchPlaceholder?: string
  emptyText?: string
  disabled?: boolean
  /** When set, the list starts with this "none" choice, which clears the value. */
  clearLabel?: string
  className?: string
  renderValue?: (option: SearchableOption) => ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const selected = options.find((option) => option.value === value) ?? null
  const query = search.trim().toLowerCase()
  const filtered = query
    ? options.filter((option) =>
        `${option.label} ${option.description ?? ''} ${option.keywords ?? ''}`
          .toLowerCase()
          .includes(query),
      )
    : options

  const triggerRef = useRef<HTMLButtonElement>(null)
  const focusRestored = useRef(false)

  const choose = (next: number | null) => {
    onChange(next)
    // Put focus back on the trigger now, not when the close animation ends
    // (Radix's default). A late restore lands after a quick person has
    // already opened the next picker, and moving focus out of that one
    // closes it - category then subcategory, say.
    focusRestored.current = true
    triggerRef.current?.focus()
    setOpen(false)
    setSearch('')
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setSearch('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          id={id}
          type='button'
          variant='outline'
          role='combobox'
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn('w-full justify-between font-normal', className)}
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected ? (renderValue ? renderValue(selected) : selected.label) : placeholder}
          </span>
          <ChevronsUpDown className='ml-2 h-4 w-4 shrink-0 opacity-50' aria-hidden='true' />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className='w-[--radix-popover-trigger-width] min-w-56 p-0'
        align='start'
        // Keys typed in the list (Enter to choose, Escape to close) must not
        // bubble - through React's portal - to a parent row's own Enter-to-save.
        onKeyDown={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          if (focusRestored.current) {
            focusRestored.current = false
            event.preventDefault()
          }
        }}
      >
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={searchPlaceholder ?? t('dimensions.search')}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            {filtered.length === 0 && !clearLabel && (
              <CommandEmpty>{emptyText ?? t('commandMenu.noResults')}</CommandEmpty>
            )}
            <CommandGroup>
              {clearLabel && !query && (
                <CommandItem value='__none__' onSelect={() => choose(null)}>
                  <Check
                    className={cn('mr-2 h-4 w-4', value === null ? 'opacity-100' : 'opacity-0')}
                  />
                  <span className='text-muted-foreground'>{clearLabel}</span>
                </CommandItem>
              )}
              {filtered.map((option) => (
                <CommandItem
                  key={option.value}
                  value={String(option.value)}
                  onSelect={() => choose(option.value)}
                >
                  <Check
                    className={cn(
                      'mr-2 h-4 w-4 shrink-0',
                      option.value === value ? 'opacity-100' : 'opacity-0',
                    )}
                  />
                  <span className='flex min-w-0 flex-col'>
                    <span className='truncate'>{option.label}</span>
                    {option.description && (
                      <span className='truncate text-xs text-muted-foreground'>
                        {option.description}
                      </span>
                    )}
                  </span>
                </CommandItem>
              ))}
              {clearLabel && query && filtered.length === 0 && (
                <div className='py-6 text-center text-sm text-muted-foreground'>
                  {emptyText ?? t('commandMenu.noResults')}
                </div>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

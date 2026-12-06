import type { Account, Subcategory } from '@/client/gen/pft'

/**
 * Pure helpers behind the account, subcategory and tag pickers that every
 * transaction-entry surface shares (Quick Add, the add/edit dialogs, the
 * register's inline row, the split editor) - kept here, free of React, so
 * the rules are written once and unit-tested once.
 */

// ---- Subcategories ---------------------------------------------------------

/**
 * The subcategories a picker offers for `categoryId`: that category's own,
 * unarchived, by sort order then name. `keepId` keeps an archived one that is
 * already on the transaction being edited, so editing never silently drops it.
 */
export function subcategoriesFor(
  subcategories: readonly Subcategory[] | undefined,
  categoryId: number | null | undefined,
  keepId?: number | null,
): Subcategory[] {
  if (!categoryId || !subcategories) return []
  return subcategories
    .filter(
      (sub) => sub.category === categoryId && (!sub.is_archived || sub.id === keepId),
    )
    .sort(
      (a, b) =>
        (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name),
    )
}

/**
 * Keep a selected subcategory only while it still belongs to the selected
 * category. Changing the parent category clears an incompatible child -
 * the server would reject the pair anyway (and the database trigger behind
 * it), so the form never offers to submit one.
 */
export function reconcileSubcategory(
  subcategories: readonly Subcategory[] | undefined,
  categoryId: number | null | undefined,
  subcategoryId: number | null | undefined,
): number | null {
  if (!categoryId || !subcategoryId) return null
  const match = subcategories?.find((sub) => sub.id === subcategoryId)
  // Not loaded yet: keep it rather than clearing a valid edit-time value
  // just because the list is still in flight.
  if (!subcategories) return subcategoryId
  return match && match.category === categoryId ? subcategoryId : null
}

// ---- Accounts --------------------------------------------------------------

/**
 * Accounts a picker offers: the active budget file's, unarchived, plus
 * `keepId` (the account already on a transaction being edited, even if it
 * has since been archived - editing must not move money silently).
 */
export function selectableAccounts(
  accounts: readonly Account[] | undefined,
  budgetFileId: number | null | undefined,
  keepId?: number | null,
): Account[] {
  return (accounts ?? []).filter(
    (account) =>
      (!budgetFileId || account.budget_file === budgetFileId) &&
      (!account.is_archived || account.id === keepId),
  )
}

const REMEMBERED_ACCOUNT_KEY = 'fintrack.lastAccount'

function rememberedAccounts(): Record<string, number> {
  try {
    const raw = localStorage.getItem(REMEMBERED_ACCOUNT_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** Remember the account last used for entry in this budget file. */
export function rememberAccount(budgetFileId: number | null | undefined, accountId: number) {
  if (!budgetFileId) return
  try {
    localStorage.setItem(
      REMEMBERED_ACCOUNT_KEY,
      JSON.stringify({ ...rememberedAccounts(), [String(budgetFileId)]: accountId }),
    )
  } catch {
    // Private mode or storage disabled: the default just isn't sticky.
  }
}

/**
 * The account a new entry starts on: the one used last in this budget file
 * if it is still selectable, otherwise the first selectable one - the same
 * account `resolveDefaultAccountId` used to pick silently, now visible and
 * changeable.
 */
export function defaultAccountId(
  accounts: readonly Account[],
  budgetFileId: number | null | undefined,
): number | null {
  const remembered = budgetFileId ? rememberedAccounts()[String(budgetFileId)] : undefined
  if (remembered && accounts.some((account) => account.id === remembered)) return remembered
  return accounts[0]?.id ?? null
}

// ---- Tags ------------------------------------------------------------------

export function toggleId(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]
}

// ---- Register filters ------------------------------------------------------

export interface TransactionFilters {
  accountId?: number | null
  categoryId?: number | null
  subcategoryId?: number | null
  tagIds?: readonly number[]
  tagsMatch?: 'any' | 'all'
  startDate?: string | null
  endDate?: string | null
}

/**
 * The register's dimension filters as the list endpoint's query params
 * (LedgerTransactionViewSet._apply_dimension_filters). Absent filters are
 * omitted entirely rather than sent empty, so the SWR key - and therefore
 * the cache - only changes when a filter really does.
 */
export function transactionFilterParams(filters: TransactionFilters) {
  const params: Record<string, string> = {}
  if (filters.accountId) params.account = String(filters.accountId)
  if (filters.categoryId) params.category = String(filters.categoryId)
  if (filters.subcategoryId) params.subcategory = String(filters.subcategoryId)
  if (filters.tagIds?.length) {
    params.tags = [...filters.tagIds].sort((a, b) => a - b).join(',')
    if (filters.tagsMatch === 'all' && filters.tagIds.length > 1) params.tags_match = 'all'
  }
  if (filters.startDate) params.start_date = filters.startDate
  if (filters.endDate) params.end_date = filters.endDate
  return params
}

/** Parse `?tags=1,2` / `?account=3` style search params back into ids. */
export function idsFromParam(value: string | null): number[] {
  if (!value) return []
  return value
    .split(',')
    .map((part) => Number.parseInt(part, 10))
    .filter((id) => Number.isInteger(id) && id > 0)
}

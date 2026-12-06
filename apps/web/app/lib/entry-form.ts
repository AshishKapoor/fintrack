import { useState } from 'react'
import useSWR from 'swr'

import type { Category } from '@/client/gen/pft'
import { getDefaultBudgetFile } from '@/lib/finance-client'
import {
  useAllAccounts,
  useAllCategories,
  useAllSubcategories,
} from '@/lib/finance-lists'
import { resolveDefaultAccountId, type TransactionKind } from '@/lib/ledger'
import { defaultAccountId, selectableAccounts } from '@/lib/transaction-dimensions'

/**
 * The lists and defaults every transaction-entry surface needs - Quick Add,
 * the add/edit dialogs and the register's inline row all read the same
 * categories, subcategories and accounts, scoped to the same active file.
 *
 * `keepAccountId` keeps an archived account selectable when it is the one
 * already on a transaction being edited.
 */
export function useEntryLists(kind: TransactionKind, keepAccountId?: number | null) {
  const { data: categories, isLoading: isLoadingCategories } = useAllCategories()
  const { data: subcategories } = useAllSubcategories()
  const { data: accounts, isLoading: isLoadingAccounts } = useAllAccounts()
  const { data: activeFile } = useSWR('active-budget-file', getDefaultBudgetFile)
  const budgetFileId = activeFile?.id ?? null

  const kindCategories: Category[] = (categories ?? []).filter(
    (category) =>
      category.kind === kind &&
      !category.is_archived &&
      (budgetFileId ? category.budget_file === budgetFileId : true),
  )
  const accountOptions = selectableAccounts(accounts, budgetFileId, keepAccountId)

  return {
    budgetFileId,
    categories: kindCategories,
    subcategories,
    accounts: accountOptions,
    isLoadingCategories,
    isLoadingAccounts,
    /** Last-used (or first) account - what a fresh entry starts on. */
    suggestedAccountId: defaultAccountId(accountOptions, budgetFileId),
  }
}

/**
 * The account picker's value for a new entry: whatever the user picked, or -
 * until they touch it - the suggested default, which only becomes known once
 * the accounts list loads. Derived during render rather than copied into
 * state by an effect, so a late-loading list can never overwrite a choice.
 */
export function useAccountChoice(suggested: number | null) {
  const [picked, setPicked] = useState<number | null | undefined>(undefined)
  const accountId = picked === undefined ? suggested : picked
  return [accountId, setPicked, () => setPicked(undefined)] as const
}

/**
 * The account to post to on save. An empty ledger can genuinely have no
 * account yet (the user deleted "Cash"); resolveDefaultAccountId then creates
 * one, as entry always has.
 */
export async function accountForSave(accountId: number | null): Promise<number> {
  return accountId ?? (await resolveDefaultAccountId())
}

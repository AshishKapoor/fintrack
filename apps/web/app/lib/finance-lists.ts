import {
  getV1FinanceAccountsListKey,
  getV1FinanceCategoriesListKey,
  getV1FinancePayeesListKey,
  getV1FinanceSubcategoriesListKey,
  getV1FinanceTagsListKey,
  v1FinanceAccountsList,
  v1FinanceCategoriesList,
  v1FinancePayeesList,
  v1FinanceSubcategoriesList,
  v1FinanceTagsList,
} from '@/client/gen/pft/v1/v1'
import type { Account, Category, Payee, Subcategory, Tag } from '@/client/gen/pft'
import { useAllPages } from '@/lib/paginated'
import { useSWRConfig } from 'swr'

/**
 * Whole-list hooks for the resources every entry form needs in full.
 *
 * The generated `useV1Finance*List` hooks return one page. A category or payee
 * picker filtering client-side over page one silently hides everything past
 * the 50th row, and the user has no way to tell - so these walk `next` instead
 * (see lib/paginated.ts). `data` is the flat array, which is what the call
 * sites already expected back when list endpoints returned bare arrays.
 *
 * The SWR keys are the generated ones, so `mutate()` from a create/update
 * elsewhere still invalidates these.
 */

export const useAllCategories = () =>
  useAllPages<Category>(getV1FinanceCategoriesListKey(), (params) =>
    v1FinanceCategoriesList(params),
  )

export const useAllPayees = () =>
  useAllPages<Payee>(getV1FinancePayeesListKey(), (params) => v1FinancePayeesList(params))

/** Every account - the transaction forms' "paid from / paid into" picker. */
export const useAllAccounts = () =>
  useAllPages<Account>(getV1FinanceAccountsListKey(), (params) => v1FinanceAccountsList(params))

/**
 * Every subcategory, across all categories. Forms filter by the selected
 * category client-side (lib/transaction-dimensions.ts) rather than fetching
 * per category, so changing the category never waits on the network.
 */
export const useAllSubcategories = () =>
  useAllPages<Subcategory>(getV1FinanceSubcategoriesListKey(), (params) =>
    v1FinanceSubcategoriesList(params),
  )

export const useAllTags = () =>
  useAllPages<Tag>(getV1FinanceTagsListKey(), (params) => v1FinanceTagsList(params))

/**
 * Revalidate the category, subcategory and tag lists after a write on the
 * management screens - their `transaction_count`s and the pickers elsewhere
 * read from these same keys.
 */
export function useInvalidateDimensions() {
  const { mutate } = useSWRConfig()
  return () =>
    mutate(
      (key) => {
        const url = Array.isArray(key) ? key[0] : key
        return (
          typeof url === 'string' &&
          (url.startsWith('/api/v1/finance/categories/') ||
            url.startsWith('/api/v1/finance/subcategories/') ||
            url.startsWith('/api/v1/finance/tags/'))
        )
      },
      undefined,
      { revalidate: true },
    )
}

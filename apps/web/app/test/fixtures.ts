import type { Account, Category, Subcategory, Tag } from '@/client/gen/pft'

/**
 * One small household ledger shared by the component tests: the Goa trip
 * from the subcategories/tags/accounts feature brief.
 */
export const BUDGET_FILE = { id: 100, name: 'Home', currency_code: 'INR' }

export const ACCOUNTS = [
  { id: 1, budget_file: 100, name: 'Cash', type: 'cash', currency_code: 'INR', is_archived: false },
  {
    id: 2,
    budget_file: 100,
    name: 'HDFC Savings',
    type: 'savings',
    currency_code: 'INR',
    is_archived: false,
  },
  { id: 3, budget_file: 100, name: 'Visa', type: 'credit', currency_code: 'INR', is_archived: false },
] as unknown as Account[]

export const CATEGORIES = [
  { id: 10, budget_file: 100, name: 'Transportation', kind: 'expense', is_archived: false },
  { id: 11, budget_file: 100, name: 'Travel', kind: 'expense', is_archived: false },
  { id: 12, budget_file: 100, name: 'Salary', kind: 'income', is_archived: false },
] as unknown as Category[]

export const SUBCATEGORIES = [
  { id: 101, budget_file: 100, category: 10, name: 'Petrol', is_archived: false, sort_order: 0 },
  { id: 102, budget_file: 100, category: 10, name: 'Taxi', is_archived: false, sort_order: 0 },
  { id: 111, budget_file: 100, category: 11, name: 'Hotels', is_archived: false, sort_order: 0 },
] as unknown as Subcategory[]

export const TAGS = [
  { id: 201, budget_file: 100, name: 'Goa Trip 2026', transaction_count: 0 },
  { id: 202, budget_file: 100, name: 'Office Expenses', transaction_count: 0 },
] as unknown as Tag[]

export const list = <T,>(data: T[]) => ({
  data,
  isLoading: false,
  error: undefined,
  mutate: async () => data,
})

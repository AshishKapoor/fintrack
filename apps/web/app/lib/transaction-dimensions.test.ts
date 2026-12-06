import { describe, expect, it } from 'vitest'

import type { Account, Subcategory } from '@/client/gen/pft'
import {
  defaultAccountId,
  idsFromParam,
  reconcileSubcategory,
  rememberAccount,
  selectableAccounts,
  subcategoriesFor,
  toggleId,
  transactionFilterParams,
} from './transaction-dimensions'

const sub = (id: number, category: number, name: string, extra: Partial<Subcategory> = {}) =>
  ({ id, category, name, is_archived: false, sort_order: 0, ...extra }) as Subcategory

const account = (id: number, budgetFile: number, name: string, extra: Partial<Account> = {}) =>
  ({ id, budget_file: budgetFile, name, is_archived: false, ...extra }) as Account

const SUBS = [
  sub(1, 10, 'Restaurants'),
  sub(2, 10, 'Groceries'),
  sub(3, 10, 'Coffee', { is_archived: true }),
  sub(4, 20, 'Petrol'),
]

describe('subcategoriesFor', () => {
  it('offers only the selected category’s unarchived subcategories, sorted', () => {
    expect(subcategoriesFor(SUBS, 10).map((s) => s.name)).toEqual(['Groceries', 'Restaurants'])
    expect(subcategoriesFor(SUBS, 20).map((s) => s.name)).toEqual(['Petrol'])
  })

  it('is empty until a category is chosen', () => {
    expect(subcategoriesFor(SUBS, null)).toEqual([])
    expect(subcategoriesFor(undefined, 10)).toEqual([])
  })

  it('keeps an archived subcategory that is already on the transaction', () => {
    expect(subcategoriesFor(SUBS, 10, 3).map((s) => s.name)).toContain('Coffee')
  })

  it('respects sort_order before name', () => {
    const ordered = [sub(5, 30, 'B', { sort_order: 2 }), sub(6, 30, 'A', { sort_order: 1 })]
    expect(subcategoriesFor(ordered, 30).map((s) => s.name)).toEqual(['A', 'B'])
  })
})

describe('reconcileSubcategory', () => {
  it('keeps a subcategory that belongs to the new category', () => {
    expect(reconcileSubcategory(SUBS, 10, 1)).toBe(1)
  })

  it('clears a subcategory when the parent category changes', () => {
    expect(reconcileSubcategory(SUBS, 20, 1)).toBeNull()
  })

  it('clears when the category is cleared', () => {
    expect(reconcileSubcategory(SUBS, null, 1)).toBeNull()
  })

  it('keeps the value while the list is still loading', () => {
    expect(reconcileSubcategory(undefined, 10, 1)).toBe(1)
  })
})

describe('accounts', () => {
  const accounts = [
    account(1, 100, 'Cash'),
    account(2, 100, 'HDFC Savings'),
    account(3, 100, 'Old card', { is_archived: true }),
    account(4, 200, 'Other workspace'),
  ]

  it('offers the active file’s unarchived accounts', () => {
    expect(selectableAccounts(accounts, 100).map((a) => a.id)).toEqual([1, 2])
  })

  it('keeps an archived account that is already on the transaction', () => {
    expect(selectableAccounts(accounts, 100, 3).map((a) => a.id)).toEqual([1, 2, 3])
  })

  it('defaults to the first account, then to the one used last', () => {
    const options = selectableAccounts(accounts, 100)
    expect(defaultAccountId(options, 100)).toBe(1)
    rememberAccount(100, 2)
    expect(defaultAccountId(options, 100)).toBe(2)
  })

  it('ignores a remembered account that is no longer selectable', () => {
    rememberAccount(100, 3)
    expect(defaultAccountId(selectableAccounts(accounts, 100), 100)).toBe(1)
  })

  it('remembers per budget file', () => {
    rememberAccount(100, 2)
    expect(defaultAccountId([account(4, 200, 'Other workspace')], 200)).toBe(4)
  })

  it('has no default when there are no accounts', () => {
    expect(defaultAccountId([], 100)).toBeNull()
  })
})

describe('toggleId', () => {
  it('adds and removes', () => {
    expect(toggleId([1, 2], 3)).toEqual([1, 2, 3])
    expect(toggleId([1, 2, 3], 2)).toEqual([1, 3])
  })
})

describe('transactionFilterParams', () => {
  it('omits filters that are not set', () => {
    expect(transactionFilterParams({ tagIds: [] })).toEqual({})
  })

  it('maps every dimension onto the list endpoint’s params', () => {
    expect(
      transactionFilterParams({
        accountId: 2,
        categoryId: 10,
        subcategoryId: 1,
        tagIds: [5, 3],
        tagsMatch: 'all',
        startDate: '2026-05-01',
        endDate: '2026-05-31',
      }),
    ).toEqual({
      account: '2',
      category: '10',
      subcategory: '1',
      tags: '3,5',
      tags_match: 'all',
      start_date: '2026-05-01',
      end_date: '2026-05-31',
    })
  })

  it('only sends tags_match=all when it can matter', () => {
    expect(transactionFilterParams({ tagIds: [3], tagsMatch: 'all' })).toEqual({ tags: '3' })
  })
})

describe('idsFromParam', () => {
  it('parses comma-separated ids and drops garbage', () => {
    expect(idsFromParam('3,abc,5,-1,0')).toEqual([3, 5])
    expect(idsFromParam(null)).toEqual([])
  })
})

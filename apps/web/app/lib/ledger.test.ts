import { describe, expect, it } from 'vitest'
import type { LedgerTransaction } from '@/client/gen/pft/ledgerTransaction'
import {
  accountLegOf,
  buildPostings,
  buildSplitPostings,
  displayFields,
  splitsFromTransaction,
} from './ledger'

describe('buildPostings', () => {
  it('builds a balanced two-leg posting set for an expense', () => {
    const postings = buildPostings(1, 2, '42.50', 'expense')
    expect(postings).toEqual([
      { account: 1, amount: '-42.50', sort_order: 0 },
      { category: 2, subcategory: null, amount: '42.50', sort_order: 1 },
    ])
  })

  it('flips the sign for income', () => {
    const postings = buildPostings(1, 2, '42.50', 'income')
    expect(postings).toEqual([
      { account: 1, amount: '42.50', sort_order: 0 },
      { category: 2, subcategory: null, amount: '-42.50', sort_order: 1 },
    ])
  })
})

describe('buildSplitPostings', () => {
  it('sums every split into a single balancing account leg', () => {
    const postings = buildSplitPostings(
      1,
      [
        { categoryId: 10, amount: '20.00' },
        { categoryId: 11, amount: '30.00' },
      ],
      'expense',
    )

    expect(postings[0]).toEqual({ account: 1, amount: '-50.00', sort_order: 0 })
    expect(postings[1]).toEqual({ category: 10, subcategory: null, amount: '20.00', sort_order: 1 })
    expect(postings[2]).toEqual({ category: 11, subcategory: null, amount: '30.00', sort_order: 2 })

    // The double-entry invariant the backend re-checks server-side too.
    const total = postings.reduce((sum, p) => sum + Number(p.amount), 0)
    expect(total).toBeCloseTo(0)
  })

  it('flips every leg for income splits', () => {
    const postings = buildSplitPostings(
      1,
      [
        { categoryId: 10, amount: '20.00' },
        { categoryId: 11, amount: '5.00' },
      ],
      'income',
    )

    expect(postings[0].amount).toBe('25.00')
    expect(postings[1].amount).toBe('-20.00')
    expect(postings[2].amount).toBe('-5.00')
  })

  it('handles a single split the same as a plain two-leg transaction', () => {
    expect(buildSplitPostings(1, [{ categoryId: 2, amount: '9.99' }], 'expense')).toEqual(
      buildPostings(1, 2, '9.99', 'expense'),
    )
  })
})

describe('subcategories and accounts on postings', () => {
  it('carries each split leg its own subcategory, and keeps one account leg', () => {
    const postings = buildSplitPostings(
      7,
      [
        { categoryId: 10, subcategoryId: 101, amount: '60.00' },
        { categoryId: 10, subcategoryId: 102, amount: '25.00' },
        { categoryId: 11, subcategoryId: null, amount: '15.00' },
      ],
      'expense',
    )
    expect(postings[0]).toEqual({ account: 7, amount: '-100.00', sort_order: 0 })
    expect(postings.slice(1).map((p) => ('subcategory' in p ? p.subcategory : undefined))).toEqual([
      101, 102, null,
    ])
    expect(postings.filter((p) => 'account' in p)).toHaveLength(1)
    expect(postings.reduce((sum, p) => sum + Number(p.amount), 0)).toBeCloseTo(0)
  })

  it('buildPostings passes an optional subcategory through', () => {
    expect(buildPostings(1, 2, '5.00', 'expense', 9)[1]).toEqual({
      category: 2,
      subcategory: 9,
      amount: '5.00',
      sort_order: 1,
    })
  })

  const transaction = {
    id: 5,
    budget_file: 1,
    transaction_date: '2026-05-01',
    memo: '',
    payee_name: 'Shell',
    tags: [3, 4],
    tag_details: [
      { id: 3, name: 'Goa Trip 2026' },
      { id: 4, name: 'Family Vacation' },
    ],
    posting_lines: [
      { id: 1, account: 7, account_name: 'HDFC Savings', category: null, amount: '-100.00' },
      {
        id: 2,
        account: null,
        category: 10,
        category_name: 'Transportation',
        subcategory: 101,
        subcategory_name: 'Petrol',
        amount: '60.00',
      },
      { id: 3, account: null, category: 11, category_name: 'Travel', subcategory: null, amount: '40.00' },
    ],
  } as unknown as LedgerTransaction

  it('reads the account from the account leg', () => {
    expect(accountLegOf(transaction)?.account).toBe(7)
    const display = displayFields(transaction)
    expect(display.accountId).toBe(7)
    expect(display.accountName).toBe('HDFC Savings')
    expect(display.subcategoryName).toBe('Petrol')
    expect(display.tagNames).toEqual(['Goa Trip 2026', 'Family Vacation'])
  })

  it('round-trips an existing split back into form legs for editing', () => {
    expect(splitsFromTransaction(transaction)).toEqual([
      { categoryId: 10, subcategoryId: 101, amount: '60.00' },
      { categoryId: 11, subcategoryId: null, amount: '40.00' },
    ])
  })
})

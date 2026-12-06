import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/client/gen/pft/v1/v1'
import { ReportResult, type ReportResultData } from '@/components/report-result'
import * as financeClient from '@/lib/finance-client'
import CategoriesPage from '@/pages/category'
import ReportsPage from '@/pages/reports'
import TagsPage from '@/pages/tags'
import TransactionsPage from '@/pages/transactions'
import { renderWithApp } from '@/test/render'

/**
 * Reports that slice by subcategory, tag and account; the register's
 * filters; and the category/tag management screens' safe-delete flows.
 */

// The loading spinner morphs SVG paths at import time, which jsdom cannot measure.
vi.mock('@/components/spinner', () => ({ AnimateSpinner: () => null }))

vi.mock('@/lib/finance-lists', async () => {
  const f = await import('@/test/fixtures')
  const categories = f.CATEGORIES.map((c, i) => ({ ...c, transaction_count: i === 0 ? 3 : 0 }))
  const subcategories = f.SUBCATEGORIES.map((s) => ({
    ...s,
    category_name: f.CATEGORIES.find((c) => c.id === s.category)?.name,
    transaction_count: s.id === 101 ? 2 : 0,
  }))
  const tags = f.TAGS.map((t) => ({ ...t, transaction_count: t.id === 201 ? 4 : 0 }))
  return {
    useAllCategories: () => f.list(categories),
    useAllSubcategories: () => f.list(subcategories),
    useAllAccounts: () => f.list(f.ACCOUNTS),
    useAllTags: () => f.list(tags),
    useAllPayees: () => f.list([]),
    useInvalidateDimensions: () => async () => undefined,
  }
})

vi.mock('@/lib/finance-client', async (importOriginal) => {
  const f = await import('@/test/fixtures')
  return {
    ...(await importOriginal<typeof import('@/lib/finance-client')>()),
    getDefaultBudgetFile: async () => f.BUDGET_FILE,
    getDefaultBudgetFileId: async () => f.BUDGET_FILE.id,
    listSavedReports: vi.fn(async () => []),
    runAdhocReport: vi.fn(async () => ({ type: 'tag_spending', categories: [], tags: [] })),
  }
})

vi.mock('@/client/gen/pft/v1/v1', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/gen/pft/v1/v1')>()),
  useV1FinanceTransactionsList: vi.fn(() => ({
    data: { count: 0, next: null, previous: null, results: [] },
    isLoading: false,
    error: undefined,
    mutate: vi.fn(),
  })),
  v1FinanceSubcategoriesDestroy: vi.fn(async () => undefined),
  v1FinanceSubcategoriesCreate: vi.fn(async (payload: object) => ({ id: 900, ...payload })),
  v1FinanceCategoriesDestroy: vi.fn(async () => undefined),
  v1FinanceTagsDestroy: vi.fn(async () => undefined),
  v1FinanceTagsCreate: vi.fn(async (payload: object) => ({ id: 901, ...payload })),
}))

beforeEach(() => {
  vi.mocked(financeClient.runAdhocReport).mockClear()
  vi.mocked(api.useV1FinanceTransactionsList).mockClear()
  vi.mocked(api.v1FinanceSubcategoriesDestroy).mockClear()
  vi.mocked(api.v1FinanceCategoriesDestroy).mockClear()
  vi.mocked(api.v1FinanceTagsDestroy).mockClear()
})

const breakdown = {
  type: 'category_breakdown',
  start_date: '2026-05-01',
  end_date: '2026-05-31',
  currency_code: 'INR',
  total: '19000.00',
  transaction_count: 5,
  missing_rate: false,
  categories: [
    {
      category_id: 12,
      category: 'Food & Dining',
      kind: 'expense',
      group: 'Expenses',
      amount: '4000.00',
      percent: 21.1,
      transaction_count: 2,
      subcategories: [
        {
          subcategory_id: 31,
          subcategory: 'Restaurants',
          amount: '3500.00',
          percent_of_category: 87.5,
          percent: 18.4,
          transaction_count: 1,
        },
        {
          subcategory_id: null,
          subcategory: null,
          amount: '500.00',
          percent_of_category: 12.5,
          percent: 2.6,
          transaction_count: 1,
        },
      ],
    },
  ],
}

describe('category breakdown report', () => {
  it('shows category totals, share and counts, and drills into subcategories', async () => {
    const user = userEvent.setup()
    renderWithApp(<ReportResult result={breakdown as unknown as ReportResultData} />)
    const row = screen.getByRole('row', { name: /Food & Dining/ })
    expect(row).toHaveTextContent('21.1%')
    expect(row).toHaveTextContent('2')
    expect(screen.queryByText('Restaurants')).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', {
      name: 'Show or hide the subcategories of Food & Dining',
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Restaurants' })).toHaveAttribute(
      'href',
      '/transactions?category=12&subcategory=31&start_date=2026-05-01&end_date=2026-05-31',
    )
    expect(screen.getByText('87.5% of category')).toBeInTheDocument()
    expect(screen.getByText('No subcategory')).toBeInTheDocument()
  })
})

describe('tag spending report', () => {
  const tagResult = {
    type: 'tag_spending',
    start_date: '2026-05-01',
    end_date: '2026-05-31',
    currency_code: 'INR',
    total: '18500.00',
    transaction_count: 4,
    overlap_amount: '9000.00',
    missing_rate: false,
    filters: { tag_ids: [201, 202], tags_match: 'any' },
    tags: [
      { tag_id: 201, tag: 'Goa Trip 2026', amount: '18500.00', percent: 100, transaction_count: 4 },
      { tag_id: 202, tag: 'Family Vacation', amount: '9000.00', percent: 48.6, transaction_count: 1 },
    ],
    categories: breakdown.categories,
    transactions: [
      {
        id: 1,
        transaction_date: '2026-05-02',
        payee: '',
        memo: 'Beach resort',
        amount: '9000.00',
        account: 'HDFC Savings',
        categories: [{ category: 'Travel', subcategory: 'Hotels' }],
        tags: [
          { id: 202, name: 'Family Vacation' },
          { id: 201, name: 'Goa Trip 2026' },
        ],
      },
    ],
    transactions_truncated: false,
  }

  it('shows the deduplicated total, explains the overlap, and lists the transactions', () => {
    renderWithApp(<ReportResult result={tagResult as unknown as ReportResultData} />)
    expect(screen.getByText('Total spent').nextSibling).toHaveTextContent('18,500')
    expect(screen.getByText(/counts them once/)).toHaveTextContent('9,000')
    const tags = screen.getByRole('heading', { name: 'By tag' }).closest('section') as HTMLElement
    expect(within(tags).getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('cell', { name: 'Travel › Hotels' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open in transactions' })).toHaveAttribute(
      'href',
      '/transactions?tags=201,202&start_date=2026-05-01&end_date=2026-05-31',
    )
  })
})

describe('account summary report', () => {
  it('shows each account’s flows and links to its transaction history', () => {
    renderWithApp(
      <ReportResult
        result={
          {
            type: 'account_summary',
            start_date: '2026-05-01',
            end_date: '2026-05-31',
            currency_code: 'INR',
            missing_rate: false,
            accounts: [
              {
                account_id: 2,
                name: 'HDFC Savings',
                type: 'savings',
                is_archived: false,
                currency_code: 'INR',
                opening_balance: '0.00',
                closing_balance: '35000.00',
                converted_closing_balance: '35000.00',
                income: '50000.00',
                expenses: '15000.00',
                transfers_in: '0.00',
                transfers_out: '0.00',
                net_change: '35000.00',
                transaction_count: 4,
                trend: [{ year: 2026, month: 5, income: '50000.00', expenses: '15000.00' }],
              },
            ],
          } as unknown as ReportResultData
        }
      />,
    )
    const link = screen.getByRole('link', { name: 'HDFC Savings' })
    expect(link).toHaveAttribute(
      'href',
      '/transactions?account=2&start_date=2026-05-01&end_date=2026-05-31',
    )
    expect(screen.getByText('Savings · INR')).toBeInTheDocument()
    const trend = screen
      .getByRole('heading', { name: 'Monthly spending by account' })
      .closest('section') as HTMLElement
    expect(within(trend).getByRole('row', { name: /HDFC Savings/ })).toHaveTextContent('15,000')
  })
})

describe('reports page filters', () => {
  it('a tag deep link runs the tag report with that tag', async () => {
    renderWithApp(<ReportsPage />, {
      route: '/reports?type=tag_spending&tags=201&start_date=2026-01-01',
    })
    await waitFor(() => expect(financeClient.runAdhocReport).toHaveBeenCalled())
    expect(vi.mocked(financeClient.runAdhocReport).mock.calls[0][0]).toEqual({
      report_type: 'tag_spending',
      start_date: '2026-01-01',
      end_date: expect.any(String),
      kind: 'expense',
      tag_ids: [201],
    })
  })

  it('combines account, category and subcategory filters', async () => {
    const user = userEvent.setup()
    renderWithApp(<ReportsPage />, {
      route: '/reports?type=category_breakdown&account=2&category=10&subcategory=101',
    })
    await waitFor(() => expect(financeClient.runAdhocReport).toHaveBeenCalled())
    expect(vi.mocked(financeClient.runAdhocReport).mock.calls[0][0]).toMatchObject({
      report_type: 'category_breakdown',
      kind: 'expense',
      account_ids: [2],
      category_ids: [10],
      subcategory_ids: [101],
    })

    // Changing the category clears the now-incompatible subcategory filter.
    await user.click(screen.getByRole('combobox', { name: 'Category' }))
    await user.click(await screen.findByRole('option', { name: 'Travel' }))
    await user.click(screen.getByRole('button', { name: 'Show' }))
    await waitFor(() => expect(financeClient.runAdhocReport).toHaveBeenCalledTimes(2))
    const second = vi.mocked(financeClient.runAdhocReport).mock.calls[1][0]
    expect(second).toMatchObject({ category_ids: [11], account_ids: [2] })
    expect(second).not.toHaveProperty('subcategory_ids')
  })

  it('an account summary deep link filters by account', async () => {
    renderWithApp(<ReportsPage />, { route: '/reports?type=account_summary&account=3' })
    await waitFor(() => expect(financeClient.runAdhocReport).toHaveBeenCalled())
    expect(vi.mocked(financeClient.runAdhocReport).mock.calls[0][0]).toMatchObject({
      report_type: 'account_summary',
      account_ids: [3],
    })
  })
})

describe('transaction register filters', () => {
  it('reads account, category, subcategory, tag and date filters from the URL', () => {
    renderWithApp(<TransactionsPage />, {
      route:
        '/transactions?account=2&category=10&subcategory=101&tags=201,202&tags_match=all&start_date=2026-05-01&end_date=2026-05-31',
    })
    expect(api.useV1FinanceTransactionsList).toHaveBeenLastCalledWith(
      expect.objectContaining({
        account: '2',
        category: '10',
        subcategory: '101',
        tags: '201,202',
        tags_match: 'all',
        start_date: '2026-05-01',
        end_date: '2026-05-31',
        page: 1,
      }),
    )
    expect(screen.getByRole('combobox', { name: 'Filter by account' })).toHaveTextContent(
      'HDFC Savings',
    )
    expect(screen.getByRole('combobox', { name: 'Filter by subcategory' })).toHaveTextContent(
      'Petrol',
    )
  })

  it('clearing filters drops them from the request', async () => {
    const user = userEvent.setup()
    renderWithApp(<TransactionsPage />, { route: '/transactions?account=2' })
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    const params = vi.mocked(api.useV1FinanceTransactionsList).mock.lastCall?.[0] ?? {}
    expect(params).not.toHaveProperty('account')
  })

  it('shows category, subcategory, account and tags on each row', () => {
    vi.mocked(api.useV1FinanceTransactionsList).mockReturnValueOnce({
      data: {
        count: 1,
        next: null,
        previous: null,
        results: [
          {
            id: 1,
            budget_file: 100,
            transaction_date: '2026-05-01',
            memo: 'Fuel',
            payee_name: 'Shell',
            tags: [201],
            tag_details: [{ id: 201, name: 'Goa Trip 2026' }],
            posting_lines: [
              { id: 1, account: 2, account_name: 'HDFC Savings', category: null, amount: '-4000.00' },
              {
                id: 2,
                account: null,
                category: 10,
                category_name: 'Transportation',
                subcategory: 101,
                subcategory_name: 'Petrol',
                amount: '4000.00',
              },
            ],
          },
        ],
      },
      isLoading: false,
      error: undefined,
      mutate: vi.fn(),
    } as never)
    renderWithApp(<TransactionsPage />, { route: '/transactions' })
    const row = screen.getByRole('row', { name: /Fuel/ })
    expect(row).toHaveTextContent('Transportation')
    expect(row).toHaveTextContent('Petrol')
    expect(row).toHaveTextContent('HDFC Savings')
    expect(row).toHaveTextContent('Goa Trip 2026')
    expect(row).toHaveTextContent('Shell')
  })
})

describe('categories screen', () => {
  it('lists subcategories under their parent and adds a new one', async () => {
    const user = userEvent.setup()
    renderWithApp(<CategoriesPage />)
    await user.click(
      screen.getByRole('button', { name: 'Show or hide subcategories of Transportation' }),
    )
    expect(screen.getByText('Petrol')).toBeInTheDocument()
    expect(screen.getByText('Taxi')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add a subcategory to Transportation' }))
    await user.type(screen.getByLabelText('Subcategory name'), 'Parking')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.v1FinanceSubcategoriesCreate).toHaveBeenCalledWith({
        category: 10,
        name: 'Parking',
      }),
    )
  })

  it('a used subcategory is detached or moved, never silently deleted', async () => {
    const user = userEvent.setup()
    renderWithApp(<CategoriesPage />)
    await user.click(
      screen.getByRole('button', { name: 'Show or hide subcategories of Transportation' }),
    )
    await user.click(screen.getByRole('button', { name: 'Delete Petrol' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('2 transactions use this subcategory')

    await user.click(within(dialog).getByLabelText('Move them to another subcategory'))
    await user.click(within(dialog).getByRole('combobox', { name: 'Move them to another subcategory' }))
    await user.click(await screen.findByRole('option', { name: 'Taxi' }))
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(api.v1FinanceSubcategoriesDestroy).toHaveBeenCalledWith('101', { reassign_to: 102 }),
    )
  })

  it('a used category needs a same-kind target before it can be deleted', async () => {
    const user = userEvent.setup()
    renderWithApp(<CategoriesPage />)
    const row = screen.getByRole('row', { name: /Transportation/ })
    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('3 transactions use this category')
    const confirm = within(dialog).getByRole('button', { name: 'Move and delete' })
    expect(confirm).toBeDisabled()

    await user.click(within(dialog).getByRole('combobox', { name: 'Move its transactions to' }))
    const options = (await screen.findAllByRole('option')).map((option) => option.textContent)
    // Only expense categories: income "Salary" is not offered.
    expect(options).toEqual(['Travel'])
    await user.click(screen.getByRole('option', { name: 'Travel' }))
    await user.click(confirm)
    await waitFor(() =>
      expect(api.v1FinanceCategoriesDestroy).toHaveBeenCalledWith('10', { reassign_to: 11 }),
    )
  })
})

describe('tags screen', () => {
  it('searches, links each tag to its transactions and report, and confirms deletes', async () => {
    const user = userEvent.setup()
    renderWithApp(<TagsPage />)
    expect(screen.getByRole('row', { name: /Goa Trip 2026/ })).toHaveTextContent('4')

    await user.type(screen.getByRole('searchbox', { name: 'Search tags' }), 'office')
    expect(screen.queryByRole('row', { name: /Goa Trip 2026/ })).not.toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox', { name: 'Search tags' }))

    expect(
      screen.getByRole('link', { name: 'Transactions tagged Goa Trip 2026' }),
    ).toHaveAttribute('href', '/transactions?tags=201')
    expect(
      screen.getByRole('link', { name: 'Spending report for Goa Trip 2026' }),
    ).toHaveAttribute('href', '/reports?type=tag_spending&tags=201&start_date=2000-01-01')

    await user.click(screen.getByRole('button', { name: 'Delete Goa Trip 2026' }))
    const alert = await screen.findByRole('alertdialog')
    expect(alert).toHaveTextContent('removed from 4 transactions')
    await user.click(within(alert).getByRole('button', { name: 'Delete tag' }))
    await waitFor(() => expect(api.v1FinanceTagsDestroy).toHaveBeenCalledWith('201'))
  })

  it('creates a tag', async () => {
    const user = userEvent.setup()
    renderWithApp(<TagsPage />)
    await user.click(screen.getByRole('button', { name: 'New tag' }))
    await user.type(screen.getByLabelText('Name'), 'Home Renovation')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.v1FinanceTagsCreate).toHaveBeenCalledWith({
        budget_file: 100,
        name: 'Home Renovation',
      }),
    )
  })
})

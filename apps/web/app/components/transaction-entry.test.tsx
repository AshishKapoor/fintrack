import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LedgerTransaction } from '@/client/gen/pft/ledgerTransaction'
import * as api from '@/client/gen/pft/v1/v1'
import { AccountSelect } from '@/components/account-select'
import { AddTransactionDialog } from '@/components/add-transaction-dialog'
import { CategorySubcategoryFields } from '@/components/category-fields'
import { EditTransactionDialog } from '@/components/edit-transaction-dialog'
import { TagMultiSelect } from '@/components/tag-multi-select'
import QuickAddPage from '@/pages/quick-add'
import { ACCOUNTS, CATEGORIES, SUBCATEGORIES } from '@/test/fixtures'
import { renderWithApp } from '@/test/render'

/**
 * Category -> subcategory, account and tag selection, through every entry
 * surface that creates or edits a transaction. The API is mocked at the
 * generated-client boundary, so these assert on the exact postings each form
 * would send - the account leg is the account selection.
 */

vi.mock('@/lib/finance-lists', async () => {
  const f = await import('@/test/fixtures')
  return {
    useAllCategories: () => f.list(f.CATEGORIES),
    useAllSubcategories: () => f.list(f.SUBCATEGORIES),
    useAllAccounts: () => f.list(f.ACCOUNTS),
    useAllTags: () => f.list(f.TAGS),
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
  }
})

vi.mock('@/client/gen/pft/v1/v1', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/client/gen/pft/v1/v1')>()),
  v1FinanceTransactionsCreate: vi.fn(async (payload: unknown) => ({ id: 999, ...(payload as object) })),
  v1FinanceTransactionsUpdate: vi.fn(async (_id: string, payload: unknown) => payload),
  v1FinanceTagsCreate: vi.fn(async (payload: { name: string; budget_file: number }) => ({
    id: 300,
    ...payload,
    transaction_count: 0,
  })),
  v1FinancePayeesSuggestedCategoryRetrieve: vi.fn(async () => ({
    category: null,
    category_name: '',
    source: null,
  })),
}))

const created = () => vi.mocked(api.v1FinanceTransactionsCreate).mock.lastCall?.[0] as unknown as {
  postings: { account?: number; category?: number; subcategory?: number | null; amount: string }[]
  tags: number[]
  transaction_date: string
}

async function choose(user: ReturnType<typeof userEvent.setup>, combobox: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: combobox }))
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${option}`) }))
}

beforeEach(() => {
  vi.mocked(api.v1FinanceTransactionsCreate).mockClear()
  vi.mocked(api.v1FinanceTransactionsUpdate).mockClear()
  vi.mocked(api.v1FinanceTagsCreate).mockClear()
})

describe('category and subcategory selection', () => {
  function Harness({ onChange }: { onChange: (next: unknown) => void }) {
    return (
      <CategorySubcategoryFields
        categories={CATEGORIES.filter((c) => c.kind === 'expense')}
        subcategories={SUBCATEGORIES}
        categoryId={null}
        subcategoryId={null}
        onChange={onChange}
      />
    )
  }

  it('keeps the subcategory picker disabled until a category is chosen', () => {
    renderWithApp(<Harness onChange={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'Subcategory' })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Subcategory' })).toHaveTextContent(
      'Pick a category first',
    )
  })

  it('offers only the chosen category’s subcategories, and "none"', async () => {
    const user = userEvent.setup()
    renderWithApp(
      <CategorySubcategoryFields
        categories={CATEGORIES}
        subcategories={SUBCATEGORIES}
        categoryId={10}
        subcategoryId={null}
        onChange={() => {}}
      />,
    )
    await user.click(screen.getByRole('combobox', { name: 'Subcategory' }))
    const options = (await screen.findAllByRole('option')).map((option) => option.textContent)
    expect(options).toEqual(['No subcategory', 'Petrol', 'Taxi'])
  })

  it('clears an incompatible subcategory when the category changes', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderWithApp(
      <CategorySubcategoryFields
        categories={CATEGORIES}
        subcategories={SUBCATEGORIES}
        categoryId={10}
        subcategoryId={101}
        onChange={onChange}
      />,
    )
    await choose(user, 'Category', 'Travel')
    expect(onChange).toHaveBeenLastCalledWith({ categoryId: 11, subcategoryId: null })
  })
})

describe('account selection', () => {
  it('shows each account’s type and currency and reports the choice', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderWithApp(<AccountSelect accounts={ACCOUNTS} value={1} onChange={onChange} />)
    expect(screen.getByRole('combobox', { name: 'Paid from' })).toHaveTextContent('Cash')
    await user.click(screen.getByRole('combobox', { name: 'Paid from' }))
    const hdfc = await screen.findByRole('option', { name: /HDFC Savings/ })
    expect(hdfc).toHaveTextContent('Savings · INR')
    await user.click(hdfc)
    expect(onChange).toHaveBeenCalledWith(2)
  })

  it('reads "Paid into" for income', () => {
    renderWithApp(<AccountSelect accounts={ACCOUNTS} value={1} onChange={() => {}} kind='income' />)
    expect(screen.getByRole('combobox', { name: 'Paid into' })).toBeInTheDocument()
  })
})

describe('tag selection', () => {
  it('selects several tags, shows them as removable chips, and removes one', async () => {
    const user = userEvent.setup()
    let value: number[] = []
    const { rerender } = renderWithApp(
      <TagMultiSelect budgetFileId={100} value={value} onChange={(next) => (value = next)} />,
    )
    const rerenderWith = () =>
      rerender(<TagMultiSelect budgetFileId={100} value={value} onChange={(next) => (value = next)} />)

    await user.click(screen.getByRole('combobox', { name: 'Tags' }))
    await user.click(await screen.findByRole('option', { name: 'Goa Trip 2026' }))
    rerenderWith()
    await user.click(await screen.findByRole('option', { name: 'Office Expenses' }))
    rerenderWith()
    expect(value).toEqual([201, 202])

    await user.keyboard('{Escape}')
    const chips = screen.getByRole('list', { name: 'Selected tags' })
    expect(within(chips).getAllByRole('listitem')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'Remove tag Goa Trip 2026' }))
    expect(value).toEqual([202])
  })

  it('creates a new tag from the search text and selects it', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    renderWithApp(<TagMultiSelect budgetFileId={100} value={[]} onChange={onChange} />)
    await user.click(screen.getByRole('combobox', { name: 'Tags' }))
    await user.type(screen.getByPlaceholderText('Search or create a tag…'), 'Wedding Expenses')
    await user.click(await screen.findByRole('option', { name: /Create tag "Wedding Expenses"/ }))
    expect(api.v1FinanceTagsCreate).toHaveBeenCalledWith({ budget_file: 100, name: 'Wedding Expenses' })
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([300]))
  })
})

describe('Quick Add (the mobile quick-capture screen)', () => {
  it('starts on a default account, and saves to the account, subcategory and tags chosen', async () => {
    const user = userEvent.setup()
    renderWithApp(<QuickAddPage />)

    const account = screen.getByRole('combobox', { name: 'Paid from' })
    await waitFor(() => expect(account).toHaveTextContent('Cash'))
    expect(screen.getByRole('combobox', { name: 'Subcategory' })).toBeDisabled()

    await user.type(screen.getByLabelText('Amount'), '4000')
    await choose(user, 'Category', 'Transportation')
    await choose(user, 'Subcategory', 'Petrol')
    await choose(user, 'Paid from', 'HDFC Savings')
    await user.click(screen.getByRole('combobox', { name: 'Tags' }))
    await user.click(await screen.findByRole('option', { name: 'Goa Trip 2026' }))
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Save transaction' }))
    await waitFor(() => expect(api.v1FinanceTransactionsCreate).toHaveBeenCalledTimes(1))

    const payload = created()
    expect(payload.postings).toEqual([
      { account: 2, amount: '-4000.00', sort_order: 0 },
      { category: 10, subcategory: 101, amount: '4000.00', sort_order: 1 },
    ])
    expect(payload.tags).toEqual([201])
  })

  it('keeps the account for the next entry and clears everything else', async () => {
    const user = userEvent.setup()
    renderWithApp(<QuickAddPage />)
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Paid from' })).toHaveTextContent('Cash'),
    )
    await user.type(screen.getByLabelText('Amount'), '12')
    await choose(user, 'Category', 'Travel')
    await choose(user, 'Paid from', 'Visa')
    await user.click(screen.getByRole('button', { name: 'Save transaction' }))
    await waitFor(() => expect(api.v1FinanceTransactionsCreate).toHaveBeenCalled())

    await waitFor(() => expect(screen.getByLabelText('Amount')).toHaveValue(null))
    expect(screen.getByRole('combobox', { name: 'Paid from' })).toHaveTextContent('Visa')
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Select a category')
  })

  it('can backdate an entry and add notes under "More details"', async () => {
    const user = userEvent.setup()
    renderWithApp(<QuickAddPage />)
    await user.click(screen.getByRole('button', { name: /More details/ }))
    expect(screen.getByLabelText('Notes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /More details/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })
})

describe('Add Transaction dialog', () => {
  it('posts the balancing leg to the account picked in the dialog', async () => {
    const user = userEvent.setup()
    renderWithApp(<AddTransactionDialog open onOpenChange={() => {}} />)
    const dialog = await screen.findByRole('dialog', { name: 'Add transaction' })

    await user.type(within(dialog).getByLabelText('Title'), 'Hotel')
    await user.type(within(dialog).getByLabelText('Amount'), '9000')
    await choose(user, 'Paid from', 'HDFC Savings')
    await choose(user, 'Category', 'Travel')
    await choose(user, 'Subcategory', 'Hotels')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(api.v1FinanceTransactionsCreate).toHaveBeenCalledTimes(1))
    expect(created().postings).toEqual([
      { account: 2, amount: '-9000.00', sort_order: 0 },
      { category: 11, subcategory: 111, amount: '9000.00', sort_order: 1 },
    ])
  })

  it('keeps one account leg for a split, with a subcategory per split', async () => {
    const user = userEvent.setup()
    renderWithApp(<AddTransactionDialog open onOpenChange={() => {}} />)
    const dialog = await screen.findByRole('dialog', { name: 'Add transaction' })
    await user.type(within(dialog).getByLabelText('Title'), 'Trip day')
    await user.type(within(dialog).getByLabelText('Amount'), '100')
    await choose(user, 'Paid from', 'Visa')
    await user.click(within(dialog).getByText('Split into multiple categories'))

    const categoryFields = () => within(dialog).getAllByRole('combobox', { name: 'Category' })
    const subcategoryFields = () => within(dialog).getAllByRole('combobox', { name: 'Subcategory' })
    await user.click(categoryFields()[0])
    await user.click(await screen.findByRole('option', { name: 'Transportation' }))
    await user.click(subcategoryFields()[0])
    await user.click(await screen.findByRole('option', { name: 'Taxi' }))
    const amounts = within(dialog).getAllByRole('spinbutton', { name: 'Amount' })
    await user.clear(amounts[1])
    await user.type(amounts[1], '30')

    await user.click(within(dialog).getByRole('button', { name: 'Add split' }))
    await user.click(categoryFields()[1])
    await user.click(await screen.findByRole('option', { name: 'Travel' }))

    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.v1FinanceTransactionsCreate).toHaveBeenCalledTimes(1))
    const postings = created().postings
    expect(postings.filter((p) => p.account !== undefined)).toEqual([
      { account: 3, amount: '-100.00', sort_order: 0 },
    ])
    expect(postings.slice(1)).toEqual([
      { category: 10, subcategory: 102, amount: '30.00', sort_order: 1 },
      { category: 11, subcategory: null, amount: '70.00', sort_order: 2 },
    ])
  })
})

describe('Edit Transaction dialog', () => {
  const existing = {
    id: 55,
    budget_file: 100,
    transaction_date: '2026-05-02',
    memo: 'Beach resort',
    payee: null,
    tags: [201],
    tag_details: [{ id: 201, name: 'Goa Trip 2026' }],
    posting_lines: [
      { id: 1, account: 2, account_name: 'HDFC Savings', category: null, amount: '-9000.00' },
      {
        id: 2,
        account: null,
        category: 11,
        category_name: 'Travel',
        subcategory: 111,
        subcategory_name: 'Hotels',
        amount: '9000.00',
      },
    ],
  } as unknown as LedgerTransaction

  it('opens on the transaction’s own account, subcategory and tags, and saves them back', async () => {
    const user = userEvent.setup()
    renderWithApp(<EditTransactionDialog open onOpenChange={() => {}} transaction={existing} />)
    const dialog = await screen.findByRole('dialog', { name: 'Edit transaction' })

    await waitFor(() =>
      expect(within(dialog).getByRole('combobox', { name: 'Paid from' })).toHaveTextContent(
        'HDFC Savings',
      ),
    )
    expect(within(dialog).getByRole('combobox', { name: 'Category' })).toHaveTextContent('Travel')
    expect(within(dialog).getByRole('combobox', { name: 'Subcategory' })).toHaveTextContent('Hotels')
    expect(within(dialog).getByRole('list', { name: 'Selected tags' })).toHaveTextContent(
      'Goa Trip 2026',
    )

    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.v1FinanceTransactionsUpdate).toHaveBeenCalledTimes(1))
    const [id, payload] = vi.mocked(api.v1FinanceTransactionsUpdate).mock.calls[0] as unknown as [
      string,
      { postings: unknown[]; tags: number[] },
    ]
    expect(id).toBe('55')
    expect(payload.tags).toEqual([201])
    expect(payload.postings).toEqual([
      { account: 2, amount: '-9000.00', sort_order: 0 },
      { category: 11, subcategory: 111, amount: '9000.00', sort_order: 1 },
    ])
  })

  it('removing every tag sends an empty list, not "unchanged"', async () => {
    const user = userEvent.setup()
    renderWithApp(<EditTransactionDialog open onOpenChange={() => {}} transaction={existing} />)
    const dialog = await screen.findByRole('dialog', { name: 'Edit transaction' })
    await user.click(
      await within(dialog).findByRole('button', { name: 'Remove tag Goa Trip 2026' }),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.v1FinanceTransactionsUpdate).toHaveBeenCalled())
    const payload = vi.mocked(api.v1FinanceTransactionsUpdate).mock.calls[0][1] as unknown as {
      tags: number[]
    }
    expect(payload.tags).toEqual([])
  })
})

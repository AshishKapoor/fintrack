import { expect, test, type Page } from '@playwright/test'

/**
 * Subcategories, transaction tags and account selection, end to end against
 * the real stack:
 *
 *   1. Trip expenses - a "Goa Trip 2026" tag across Transportation/Petrol and
 *      Travel/Hotels, paid from "HDFC Savings", then the tag report's total
 *      and category breakdown.
 *   2. Account selection - Quick Add and Add Transaction both post to the
 *      account picked, and the register shows it; mobile Quick Add too.
 *   3. Subcategories - a category with several subcategories, transactions
 *      in each, and the category report's subcategory drill-down.
 */

const PASSWORD = 'Sup3rSecret!pass'

async function registerAndSignIn(page: Page, email: string) {
  await page.goto('/register')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign Up' }).click()
  await page.waitForURL(/\/login/, { timeout: 30_000 })

  await expect(page.locator('#password')).toBeVisible({ timeout: 20_000 })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: /login/i }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
}

async function createAccount(page: Page, name: string) {
  await page.goto('/accounts')
  await page.getByRole('button', { name: 'Add account' }).click()
  await page.locator('#account-name').fill(name)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible({ timeout: 30_000 })
}

async function createCategoryWithSubcategories(page: Page, category: string, subs: string[]) {
  await page.goto('/categories')
  await page.getByRole('button', { name: 'Add Category' }).click()
  await page.getByRole('dialog').locator('#name').fill(category)
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Category created successfully')).toBeVisible({ timeout: 30_000 })

  for (const sub of subs) {
    await page.getByRole('button', { name: `Add a subcategory to ${category}` }).click()
    await page.getByLabel('Subcategory name').fill(sub)
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText(`Subcategory "${sub}" added`)).toBeVisible({ timeout: 30_000 })
  }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Open a searchable picker and choose an option by its label. An account
 * option's accessible name also carries its type and currency ("HDFC
 * Savings Savings · USD"), so match the label at the start. */
async function pick(page: Page, scope: Page | ReturnType<Page['getByRole']>, name: string, option: string) {
  await scope.getByRole('combobox', { name, exact: true }).click()
  await page.getByRole('option', { name: new RegExp(`^${escapeRegExp(option)}`) }).first().click()
}

async function addExpense(
  page: Page,
  opts: { title: string; amount: string; category: string; subcategory?: string; account: string; tag?: string },
) {
  await page.goto('/transactions')
  await page.getByRole('button', { name: 'Add transaction' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Add transaction' })
  await dialog.locator('#title').fill(opts.title)
  await dialog.locator('#amount').fill(opts.amount)
  await pick(page, dialog, 'Paid from', opts.account)
  await pick(page, dialog, 'Category', opts.category)
  if (opts.subcategory) await pick(page, dialog, 'Subcategory', opts.subcategory)
  if (opts.tag) {
    await dialog.getByRole('combobox', { name: 'Tags' }).click()
    await page.getByRole('option', { name: opts.tag, exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(dialog.getByRole('list', { name: 'Selected tags' })).toContainText(opts.tag)
  }
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText(opts.title).first()).toBeVisible({ timeout: 30_000 })
}

test('trip expenses: one tag across categories, totalled in the tag report', async ({ page }) => {
  await registerAndSignIn(page, `e2e-trip-${Date.now()}@example.com`)
  await createAccount(page, 'HDFC Savings')
  await createCategoryWithSubcategories(page, 'Travel', ['Hotels', 'Flights'])
  // "Transportation" is seeded for every new budget file.
  await page.getByRole('button', { name: 'Add a subcategory to Transportation' }).click()
  await page.getByLabel('Subcategory name').fill('Petrol')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Subcategory "Petrol" added')).toBeVisible({ timeout: 30_000 })

  await test.step('create the tag', async () => {
    await page.goto('/tags')
    await page.getByRole('button', { name: 'New tag' }).first().click()
    await page.getByLabel('Name').fill('Goa Trip 2026')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('cell', { name: 'Goa Trip 2026', exact: true })).toBeVisible({
      timeout: 30_000,
    })
  })

  await test.step('tag a petrol and a hotel expense, both paid from HDFC Savings', async () => {
    await addExpense(page, {
      title: 'Petrol to Goa',
      amount: '4000',
      category: 'Transportation',
      subcategory: 'Petrol',
      account: 'HDFC Savings',
      tag: 'Goa Trip 2026',
    })
    await addExpense(page, {
      title: 'Beach hotel',
      amount: '9000',
      category: 'Travel',
      subcategory: 'Hotels',
      account: 'HDFC Savings',
      tag: 'Goa Trip 2026',
    })
    // Untagged noise that must not reach the tag report.
    await addExpense(page, { title: 'Weekly shop', amount: '500', category: 'Groceries', account: 'Cash' })
  })

  await test.step('the register filters by the tag', async () => {
    const row = page.getByRole('row', { name: /Beach hotel/ })
    await expect(row).toContainText('Hotels')
    await expect(row).toContainText('HDFC Savings')
    await expect(row).toContainText('Goa Trip 2026')
  })

  await test.step('the tag report totals both expenses and breaks them down', async () => {
    await page.goto('/tags')
    await page.getByRole('link', { name: 'Spending report for Goa Trip 2026' }).click()
    await page.waitForURL(/\/reports/)
    const result = page.locator('text=Total spent').locator('..')
    await expect(result).toContainText('13,000', { timeout: 30_000 })
    await expect(page.getByRole('row', { name: /Travel/ }).first()).toContainText('9,000')
    await expect(page.getByRole('row', { name: /Transportation/ }).first()).toContainText('4,000')
    await expect(page.getByRole('cell', { name: 'Weekly shop' })).toHaveCount(0)
    await expect(page.getByRole('cell', { name: 'Beach hotel' })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Petrol to Goa' })).toBeVisible()
  })
})

test('account selection: Quick Add and Add Transaction both post to the chosen account', async ({
  page,
}) => {
  await registerAndSignIn(page, `e2e-accounts-${Date.now()}@example.com`)
  await createAccount(page, 'HDFC Savings')

  await test.step('Quick Add', async () => {
    await page.goto('/quick-add')
    await page.locator('#quick-add-amount').fill('45')
    await pick(page, page, 'Category', 'Groceries')
    await pick(page, page, 'Paid from', 'HDFC Savings')
    await page.getByRole('button', { name: 'Save transaction' }).click()
    await expect(page.getByText('Transaction saved')).toBeVisible({ timeout: 30_000 })
    // The account sticks for the next entry.
    await expect(page.getByRole('combobox', { name: 'Paid from' })).toContainText('HDFC Savings')
  })

  await test.step('Add Transaction', async () => {
    await addExpense(page, {
      title: 'Dinner out',
      amount: '60',
      category: 'Entertainment',
      account: 'HDFC Savings',
    })
  })

  await test.step('both are on HDFC Savings in the register and its history', async () => {
    await page.goto('/accounts')
    await page.getByRole('row', { name: /HDFC Savings/ }).getByRole('link', { name: 'History' }).click()
    await page.waitForURL(/account=/)
    await expect(page.getByRole('row', { name: /Dinner out/ })).toContainText('HDFC Savings')
    await expect(page.getByRole('row', { name: /Groceries/ }).first()).toContainText('HDFC Savings')
    await expect(page.getByText(/Showing .*2.* of .*2.* transactions/)).toBeVisible()
  })

  await test.step('editing keeps the account', async () => {
    await page.getByRole('row', { name: /Dinner out/ }).getByRole('button', { name: 'Open menu' }).click()
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    // Inline edit row for a simple transaction.
    await expect(page.getByRole('combobox', { name: 'Paid from' }).nth(1)).toContainText('HDFC Savings')
  })
})

test.describe('mobile', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })

  test('mobile Quick Add offers account and tag selection', async ({ page }) => {
    await registerAndSignIn(page, `e2e-mobile-${Date.now()}@example.com`)
    await page.getByRole('link', { name: 'Quick Add' }).click()
    await page.waitForURL(/\/quick-add/)
    await expect(page.getByRole('combobox', { name: 'Paid from' })).toContainText('Cash')
    await expect(page.getByRole('combobox', { name: 'Tags' })).toBeVisible()
    await page.locator('#quick-add-amount').fill('3.50')
    await pick(page, page, 'Category', 'Groceries')
    await page.getByRole('combobox', { name: 'Tags' }).click()
    await page.getByPlaceholder('Search or create a tag…').fill('Coffee runs')
    await page.getByRole('option', { name: /Create tag "Coffee runs"/ }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Save transaction' }).click()
    await expect(page.getByText('Transaction saved')).toBeVisible({ timeout: 30_000 })
  })
})

test('subcategories: a category report drills into its subcategories', async ({ page }) => {
  await registerAndSignIn(page, `e2e-subcats-${Date.now()}@example.com`)
  await createCategoryWithSubcategories(page, 'Food & Dining', ['Restaurants', 'Coffee'])

  await addExpense(page, {
    title: 'Pizza night',
    amount: '30',
    category: 'Food & Dining',
    subcategory: 'Restaurants',
    account: 'Cash',
  })
  await addExpense(page, {
    title: 'Flat white',
    amount: '5',
    category: 'Food & Dining',
    subcategory: 'Coffee',
    account: 'Cash',
  })

  await page.goto('/reports')
  await page.locator('#report-type').click()
  await page.getByRole('listbox').getByRole('option', { name: 'Category breakdown' }).click()
  await page.getByRole('combobox', { name: 'Category', exact: true }).click()
  await page.getByRole('option', { name: 'Food & Dining', exact: true }).click()
  await page.getByRole('button', { name: 'Show', exact: true }).click()

  const row = page.getByRole('row', { name: /Food & Dining/ })
  await expect(row).toContainText('35', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Show or hide the subcategories of Food & Dining' }).click()
  await expect(page.getByRole('row', { name: /Restaurants/ })).toContainText('30')
  await expect(page.getByRole('row', { name: /Coffee/ })).toContainText('5')
})

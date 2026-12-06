import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { render } from '@testing-library/react'
import i18n from 'i18next'
import type { ReactElement, ReactNode } from 'react'
import { initReactI18next } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'
import { SWRConfig } from 'swr'

import { CurrencyProvider } from '@/context/currency-context'

/**
 * Render a component the way the app does: the real English catalogue (so
 * tests query by the labels a person actually sees), a router, the currency
 * context, and a fresh SWR cache per render so one test's data never leaks into the next.
 */
const english = JSON.parse(
  readFileSync(resolve(__dirname, '../../public/locales/en/translation.json'), 'utf8'),
) as Record<string, unknown>

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: english } },
    interpolation: { escapeValue: false },
  })
}

export function renderWithApp(ui: ReactElement, { route = '/' }: { route?: string } = {}) {
  // One cache per render call, kept across rerender() - a `wrapper` is
  // re-applied by rerender, an inline tree would not be.
  const cache = new Map()
  function Providers({ children }: { children: ReactNode }) {
    return (
      <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>
        <CurrencyProvider>
          <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
        </CurrencyProvider>
      </SWRConfig>
    )
  }
  return render(ui, { wrapper: Providers })
}

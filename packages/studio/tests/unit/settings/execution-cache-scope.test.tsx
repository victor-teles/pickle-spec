import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { ExecutionCacheScope } from '../../../src/features/settings/execution-cache-settings'

const inspection = { projectKey: 'a'.repeat(64), maxBytes: 1_024, entries: [] }

test('names the project id and shared directory of a shared cache', () => {
  const markup = renderToStaticMarkup(
    <ExecutionCacheScope
      inspection={{
        ...inspection,
        projectId: 'shop-app',
        sharedDirectory: '/work/shop/.pickle/cache',
      }}
    />,
  )

  expect(markup).toContain('Shared as project')
  expect(markup).toContain('shop-app')
  expect(markup).toContain('/work/shop/.pickle/cache')
})

test('explains that a cache without a project id stays in this checkout', () => {
  const markup = renderToStaticMarkup(
    <ExecutionCacheScope inspection={inspection} />,
  )

  expect(markup).toContain('Entries belong to this checkout')
  expect(markup).toContain('projectId')
})

import { defineBrowserProvider } from '@pickle-spec/web'
import { afterEach, expect, test, vi } from 'vitest'
import { browserProviderRegistry } from '../../../src/extensions/browser-providers'
import { extensionsSchema } from '../../../src/extensions/extensions'

afterEach(() => vi.unstubAllEnvs())

const provider = defineBrowserProvider({
  async connect() {
    return { cdpUrl: 'ws://127.0.0.1:9222/devtools/browser/x' }
  },
})

test('accepts browser providers keyed by a lowercase id', () => {
  const parsed = extensionsSchema.parse({
    browserProviders: { 'my-cloud': provider },
  })
  expect(parsed.browserProviders?.['my-cloud']).toBe(provider)
})

test.each([
  [
    { browserbase: provider },
    'browserProviders cannot replace a built-in provider',
  ],
  [{ 'My Cloud': provider }, 'browserProviders keys must be lowercase ids'],
  [{ 'my-cloud': {} }, 'Browser providers must expose connect(context)'],
])('rejects %j', (browserProviders, message) => {
  expect(() => extensionsSchema.parse({ browserProviders })).toThrow(message)
})

test('reads a provider credential from the environment without the credential store', async () => {
  vi.stubEnv('MY_CLOUD_API_KEY', 'cloud-key')
  const registry = browserProviderRegistry(
    { browserProviders: { 'my-cloud': provider } },
    {},
  )

  expect(registry.providers?.['my-cloud']).toBe(provider)
  await expect(registry.credential?.('MY_CLOUD_API_KEY')).resolves.toBe(
    'cloud-key',
  )
  await expect(registry.credential?.('UNDECLARED_KEY')).resolves.toBe(undefined)
})

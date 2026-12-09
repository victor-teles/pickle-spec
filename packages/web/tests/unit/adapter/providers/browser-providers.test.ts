import { localBrowser, type StagehandBrowser } from '@browserbasehq/stagehand'
import { finalScenarioAttempt, runScenario } from '@pickle-spec/runner'
import { parseSpecification } from '@pickle-spec/spec'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import {
  type BrowserProvider,
  type BrowserProviderOptions,
  type BrowserProviderRegistry,
  browserProviderId,
  createWebAdapter,
  defineBrowserProvider,
  diagnoseWebEnvironment,
  validateWebAdapterOptions,
  type WebAdapterOptions,
  webEnvironmentProbeKey,
  webTargetConfigurationFingerprint,
} from '../../../../index'
import { createStagehandFactory } from '../../../../src/adapter/automation/stagehand-factory'
import { resolveFidelityPolicy } from '../../../../src/adapter/configuration/fidelity'
import { resolveBrowserProvider } from '../../../../src/adapter/providers/browser-providers'
import { requiredValue } from '../../../../src/required-value'

const canaryToken = 'tok-canary-7f3a9c'
const canaryKey = 'key-canary-41b8e2'
const tokenUrl = `wss://connect.cloud.example/session/abc?token=${canaryToken}`

const noLocalRuntime = {
  launchLocalBrowser: async () => {
    throw new Error('a custom provider must not launch local Chrome')
  },
}

function registryWith(
  provider: BrowserProvider,
  credential?: BrowserProviderRegistry['credential'],
): BrowserProviderRegistry {
  return { providers: { 'test-cloud': provider }, credential }
}

const customOptions = (
  browser: WebAdapterOptions['browser'] = {},
): WebAdapterOptions => ({
  baseUrl: 'https://example.test',
  browser: { provider: 'test-cloud', ...browser },
})

function fingerprint(options: WebAdapterOptions): string {
  return webTargetConfigurationFingerprint({
    options,
    behavior: {},
    fidelity: resolveFidelityPolicy(options),
  })
}

afterEach(() => vi.restoreAllMocks())

describe('browser provider configuration', () => {
  test('derives the provider id from provider, cdpUrl, or environment', () => {
    expect(browserProviderId()).toBe('local')
    expect(browserProviderId({ environment: 'browserbase' })).toBe(
      'browserbase',
    )
    expect(browserProviderId({ cdpUrl: 'http://127.0.0.1:9222' })).toBe('cdp')
    expect(
      browserProviderId({ environment: 'local', cdpUrl: 'ws://h:1/x' }),
    ).toBe('cdp')
    expect(browserProviderId({ provider: 'test-cloud' })).toBe('test-cloud')
  })

  test('accepts a custom provider with options', () => {
    expect(() =>
      validateWebAdapterOptions(
        customOptions({ providerOptions: { region: 'eu', stealth: true } }),
      ),
    ).not.toThrow()
    expect(() =>
      validateWebAdapterOptions({
        baseUrl: 'https://example.test',
        browser: { provider: 'cdp', cdpUrl: 'http://127.0.0.1:9222' },
      }),
    ).not.toThrow()
  })

  test.each([
    [{ provider: 'Test Cloud' }, 'web.browser.provider must be a lowercase id'],
    [
      { provider: 'browserbase', environment: 'browserbase' as const },
      'web.browser.provider replaces web.browser.environment; set only one of them',
    ],
    [
      { provider: 'cdp' },
      'web.browser.provider cdp requires web.browser.cdpUrl',
    ],
    [
      { provider: 'test-cloud', cdpUrl: 'http://127.0.0.1:9222' },
      'web.browser.cdpUrl can only be used with the cdp provider',
    ],
    [
      { providerOptions: { region: 'eu' } },
      'web.browser.providerOptions requires web.browser.provider',
    ],
    [
      { provider: 'local', providerOptions: { region: 'eu' } },
      'web.browser.providerOptions cannot be used with the built-in local provider',
    ],
  ])('rejects %j', (browser, message) => {
    expect(() =>
      validateWebAdapterOptions({ baseUrl: 'https://example.test', browser }),
    ).toThrow(message)
  })
})

describe('browser provider resolution', () => {
  test('names every available provider for an unknown id', () => {
    expect(() =>
      resolveBrowserProvider(
        { provider: 'missing-cloud' },
        registryWith(defineBrowserProvider({ connect: vi.fn() })),
      ),
    ).toThrow(
      'web.browser.provider "missing-cloud" is not available. Available providers: local, cdp, browserbase, test-cloud. ' +
        'Register a custom provider under browserProviders in pickle.extensions.ts.',
    )
  })

  test('fails when the web adapter is created, unless a custom factory owns the browser', () => {
    const options = customOptions()
    expect(() => createWebAdapter(options)).toThrow(
      'web.browser.provider "test-cloud" is not available. Available providers: local, cdp, browserbase.',
    )
    expect(() => createWebAdapter(options, { launch: vi.fn() })).not.toThrow()
  })

  test('identifies a custom provider by id in the cache fingerprint and doctor key', () => {
    const custom = customOptions({ providerOptions: { region: 'eu' } })
    expect(fingerprint(custom)).toBe(
      fingerprint(customOptions({ providerOptions: { region: 'us' } })),
    )
    expect(fingerprint(custom)).not.toBe(
      fingerprint({ baseUrl: 'https://example.test' }),
    )
    expect(webEnvironmentProbeKey(custom)).toBe('test-cloud:{"region":"eu"}')
  })
})

describe('custom browser provider launch', () => {
  test('attaches to the returned endpoint and releases the session after the browser closes', async () => {
    const order: string[] = []
    const browser = mock<StagehandBrowser>({
      close: vi.fn(async () => {
        order.push('browser')
      }),
    })
    const connectBrowser = vi
      .spyOn(localBrowser, 'connect')
      .mockResolvedValue(browser)
    const connect = vi.fn(async () => ({
      cdpUrl: tokenUrl,
      extensionId: 'stagehand-extension',
      close: async () => {
        order.push('session')
      },
    }))
    const parseOptions = vi.fn((options: BrowserProviderOptions) => ({
      region: options.region ?? 'us',
    }))
    const factory = createStagehandFactory(
      registryWith(
        defineBrowserProvider({
          credentials: ['TEST_CLOUD_API_KEY'],
          parseOptions,
          connect,
        }),
        async (name) => (name === 'TEST_CLOUD_API_KEY' ? canaryKey : undefined),
      ),
    )

    const process = await factory.launch({
      browser: {
        provider: 'test-cloud',
        providerOptions: { region: 'eu' },
        headless: false,
      },
    })
    await process.close()

    expect(connect).toHaveBeenCalledWith({
      options: { region: 'eu' },
      credentials: { TEST_CLOUD_API_KEY: canaryKey },
      headless: false,
      signal: undefined,
    })
    expect(connectBrowser).toHaveBeenCalledWith({
      cdpUrl: tokenUrl,
      extensionId: 'stagehand-extension',
    })
    expect(order).toEqual(['browser', 'session'])
  })

  test('names a missing credential without opening a browser', async () => {
    const connect = vi.fn()
    const factory = createStagehandFactory(
      registryWith(
        defineBrowserProvider({ credentials: ['TEST_CLOUD_API_KEY'], connect }),
        async () => {},
      ),
    )

    await expect(
      factory.launch({ browser: { provider: 'test-cloud' } }),
    ).rejects.toThrow(
      'Browser provider "test-cloud" requires TEST_CLOUD_API_KEY. Set TEST_CLOUD_API_KEY in the environment or .env',
    )
    expect(connect).not.toHaveBeenCalled()
  })

  test('reports invalid provider options with the provider id', async () => {
    const factory = createStagehandFactory(
      registryWith(
        defineBrowserProvider({
          parseOptions() {
            throw new Error('region must be eu or us')
          },
          connect: vi.fn(),
        }),
      ),
    )

    await expect(
      factory.launch({ browser: { provider: 'test-cloud' } }),
    ).rejects.toThrow(
      'web.browser.providerOptions are invalid for browser provider "test-cloud": region must be eu or us',
    )
  })

  test('releases the session when the run is cancelled during connect', async () => {
    const controller = new AbortController()
    const close = vi.fn(async () => {})
    const connectBrowser = vi.spyOn(localBrowser, 'connect')
    const factory = createStagehandFactory(
      registryWith(
        defineBrowserProvider({
          async connect() {
            controller.abort()
            return { cdpUrl: tokenUrl, close }
          },
        }),
      ),
    )

    await expect(
      factory.launch({
        browser: { provider: 'test-cloud' },
        signal: controller.signal,
      }),
    ).rejects.toThrow()
    expect(close).toHaveBeenCalledTimes(1)
    expect(connectBrowser).not.toHaveBeenCalled()
  })

  test('redacts the session token when attaching fails', async () => {
    vi.spyOn(localBrowser, 'connect').mockRejectedValue(
      new Error(`WebSocket error at ${tokenUrl}`),
    )
    const close = vi.fn(async () => {})
    const factory = createStagehandFactory(
      registryWith(
        defineBrowserProvider({
          connect: async () => ({ cdpUrl: tokenUrl, close }),
        }),
      ),
    )

    const error = await factory
      .launch({ browser: { provider: 'test-cloud' } })
      .catch((cause: unknown) => cause)

    expect(String(error)).toContain(
      'Could not connect to browser provider "test-cloud" at wss://connect.cloud.example.',
    )
    expect(String(error)).not.toContain(canaryToken)
    expect(close).toHaveBeenCalledTimes(1)
  })

  test('rejects an endpoint that is not a CDP URL and releases the session', async () => {
    const close = vi.fn(async () => {})
    const factory = createStagehandFactory(
      registryWith(
        defineBrowserProvider({
          connect: async () => ({ cdpUrl: `ftp://h/${canaryToken}`, close }),
        }),
      ),
    )

    const error = await factory
      .launch({ browser: { provider: 'test-cloud' } })
      .catch((cause: unknown) => cause)

    expect(String(error)).toContain(
      'Browser provider "test-cloud" returned an invalid CDP endpoint',
    )
    expect(String(error)).not.toContain(canaryToken)
    expect(close).toHaveBeenCalledTimes(1)
  })

  test('keeps tokens and credentials out of a failed run result', async () => {
    const specification = parseSpecification({
      uri: 'features/home.feature',
      source: `
Feature: Home
  Scenario: Open home
    Given I am on "/"
`,
    })
    const adapter = createWebAdapter(
      customOptions({ modelApiKey: 'model-key-for-test' }),
      undefined,
      {
        browserProviders: registryWith(
          defineBrowserProvider({
            credentials: ['TEST_CLOUD_API_KEY'],
            async connect() {
              throw new Error(
                `Session request to ${tokenUrl} failed with key ${canaryKey}`,
              )
            },
          }),
          async () => canaryKey,
        ),
      },
    )
    try {
      const result = await runScenario({
        specification,
        scenario: requiredValue(specification.scenarios[0]),
        executionTargetProfile: { id: 'cloud' },
        adapter,
      })
      const serialized = JSON.stringify(result)
      expect(finalScenarioAttempt(result.result).state).toBe(
        'infrastructure-error',
      )
      expect(serialized).toContain(
        'Browser provider \\"test-cloud\\" could not open a browser',
      )
      expect(serialized).toContain('wss://connect.cloud.example')
      expect(serialized).not.toContain(canaryToken)
      expect(serialized).not.toContain(canaryKey)
    } finally {
      await adapter.dispose?.()
    }
  })
})

describe('custom browser provider doctor check', () => {
  test('reports a provider without a readiness check as configured', async () => {
    await expect(
      diagnoseWebEnvironment(
        customOptions(),
        noLocalRuntime,
        registryWith(defineBrowserProvider({ connect: vi.fn() })),
      ),
    ).resolves.toEqual({
      id: 'web.browser-provider',
      kind: 'ready',
      message:
        'Browser provider "test-cloud" credentials and options are valid; connectivity was not tested',
    })
  })

  test('runs the readiness check with parsed options and credentials', async () => {
    const check = vi.fn(async () => 'account active, 3 sessions free')
    await expect(
      diagnoseWebEnvironment(
        customOptions({ providerOptions: { region: 'eu' } }),
        noLocalRuntime,
        registryWith(
          defineBrowserProvider({
            credentials: ['TEST_CLOUD_API_KEY'],
            connect: vi.fn(),
            check,
          }),
          async () => canaryKey,
        ),
      ),
    ).resolves.toMatchObject({
      kind: 'ready',
      message: 'Browser provider "test-cloud": account active, 3 sessions free',
    })
    expect(check).toHaveBeenCalledWith({
      options: { region: 'eu' },
      credentials: { TEST_CLOUD_API_KEY: canaryKey },
    })
  })

  test('blocks a failed readiness check without leaking secrets', async () => {
    const diagnostic = await diagnoseWebEnvironment(
      customOptions(),
      noLocalRuntime,
      registryWith(
        defineBrowserProvider({
          credentials: ['TEST_CLOUD_API_KEY'],
          connect: vi.fn(),
          async check() {
            throw new Error(`401 from ${tokenUrl} for ${canaryKey}`)
          },
        }),
        async () => canaryKey,
      ),
    )

    expect(diagnostic).toMatchObject({
      id: 'web.browser-provider',
      kind: 'blocked',
      message:
        'Browser provider "test-cloud" is not ready: 401 from wss://connect.cloud.example for <redacted>',
    })
  })

  test('blocks a missing credential and an unknown provider', async () => {
    await expect(
      diagnoseWebEnvironment(
        customOptions(),
        noLocalRuntime,
        registryWith(
          defineBrowserProvider({
            credentials: ['TEST_CLOUD_API_KEY'],
            connect: vi.fn(),
          }),
          async () => {},
        ),
      ),
    ).resolves.toMatchObject({
      kind: 'blocked',
      message: expect.stringContaining(
        'Browser provider "test-cloud" requires TEST_CLOUD_API_KEY',
      ),
    })
    await expect(
      diagnoseWebEnvironment(customOptions(), noLocalRuntime),
    ).resolves.toMatchObject({
      id: 'web.browser-provider',
      kind: 'blocked',
      message: expect.stringContaining(
        'Available providers: local, cdp, browserbase.',
      ),
    })
  })
})

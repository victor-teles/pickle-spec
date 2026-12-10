import { parseSpecification } from '@pickle-spec/spec'
import { describe, expect, test } from 'vitest'
import {
  createWebAdapter,
  describeWebSessionState,
  parseWebSessionState,
  type WebAutomation,
} from '../../../../index'
import {
  localStorageRestoreScript,
  type WebSessionState,
} from '../../../../src/adapter/session/web-session-state'
import { requiredValue } from '../../../../src/required-value'
import { factoryFor } from '../../execution-cache/lifecycle/fixtures'

const canaryToken = 'canary-session-token-not-a-real-credential'

function signedInState(expires = -1): WebSessionState {
  return {
    version: 1,
    cookies: [
      {
        name: 'session',
        value: canaryToken,
        domain: 'example.test',
        path: '/',
        expires,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      },
    ],
    origins: [],
  }
}

/** An in-memory browser whose cookie jar survives export and import. */
function memoryBrowser(calls: string[]) {
  let jar: WebSessionState = { version: 1, cookies: [], origins: [] }
  const automation: WebAutomation = {
    async navigate(url) {
      calls.push(`navigate ${url}`)
    },
    async observe() {
      return []
    },
    async act() {
      calls.push('act')
      jar = signedInState()
      return { success: true }
    },
    async verify() {
      return { meetsExpectation: true, actualState: 'Signed in' }
    },
    async screenshot() {
      return new Uint8Array()
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async exportSessionState() {
      calls.push('export')
      return jar
    },
    async importSessionState(state) {
      calls.push('import')
      jar = state
    },
    async close() {},
  }
  return { automation, jar: () => jar }
}

const specification = parseSpecification({
  uri: 'features/account.feature',
  source: `
Feature: Account
  Scenario: Open account
    Given the user is on the account page
`,
})
const scenario = requiredValue(specification.scenarios[0])

describe('web session state', () => {
  test('restores state before eager navigation and before any step', async () => {
    const calls: string[] = []
    const browser = memoryBrowser(calls)
    const adapter = createWebAdapter(
      { baseUrl: 'https://example.test' },
      factoryFor(browser.automation),
      { navigationPolicy: 'eager' },
    )

    const session = await adapter.openSession({
      executionTargetProfile: { id: 'web' },
      specification,
      scenario,
      mode: 'adaptive',
      sessionState: { name: 'admin', restore: signedInState() },
    })
    await session.close()
    await adapter.dispose?.()

    expect(calls.slice(0, 2)).toEqual([
      'import',
      'navigate https://example.test',
    ])
    expect(browser.jar().cookies[0]?.value).toBe(canaryToken)
  })

  test('captures state from a setup session and restores it in another', async () => {
    const setupCalls: string[] = []
    const setupBrowser = memoryBrowser(setupCalls)
    const setupAdapter = createWebAdapter(
      { baseUrl: 'https://example.test' },
      factoryFor(setupBrowser.automation),
    )
    const setup = await setupAdapter.openSession({
      executionTargetProfile: { id: 'web' },
      specification,
      scenario,
      mode: 'adaptive',
      sessionState: { name: 'admin', capture: true },
    })
    await setupBrowser.automation.act({ description: 'sign in', handle: {} })
    const captured = await setup.captureSessionState?.()
    await setup.close()
    await setupAdapter.dispose?.()

    const dependentCalls: string[] = []
    const dependentBrowser = memoryBrowser(dependentCalls)
    const dependentAdapter = createWebAdapter(
      { baseUrl: 'https://example.test' },
      factoryFor(dependentBrowser.automation),
    )
    const dependent = await dependentAdapter.openSession({
      executionTargetProfile: { id: 'web' },
      specification,
      scenario,
      mode: 'adaptive',
      sessionState: { name: 'admin', restore: requiredValue(captured) },
    })
    await dependent.close()
    await dependentAdapter.dispose?.()

    expect(setupCalls).toContain('export')
    expect(dependentCalls[0]).toBe('import')
    expect(dependentBrowser.jar()).toEqual(signedInState())
  })

  test('does not expose capture when the session does not request it', async () => {
    const browser = memoryBrowser([])
    const adapter = createWebAdapter(
      { baseUrl: 'https://example.test' },
      factoryFor(browser.automation),
    )
    const session = await adapter.openSession({
      executionTargetProfile: { id: 'web' },
      specification,
      scenario,
      mode: 'adaptive',
    })
    await session.close()
    await adapter.dispose?.()

    expect(session).not.toHaveProperty('captureSessionState')
  })

  test('rejects restored state with an unsupported shape without echoing it', async () => {
    const browser = memoryBrowser([])
    const adapter = createWebAdapter(
      { baseUrl: 'https://example.test' },
      factoryFor(browser.automation),
    )

    const opening = adapter.openSession({
      executionTargetProfile: { id: 'web' },
      specification,
      scenario,
      mode: 'adaptive',
      sessionState: { name: 'admin', restore: { token: canaryToken } },
    })

    await expect(opening).rejects.toThrow(
      'Captured web session state has an unsupported shape',
    )
    await expect(opening).rejects.not.toThrow(canaryToken)
    await adapter.dispose?.()
  })

  test('describes empty state, cookie expiry and session cookies', () => {
    expect(
      describeWebSessionState({ version: 1, cookies: [], origins: [] }),
    ).toEqual({ empty: true })
    expect(describeWebSessionState(signedInState(1_900_000_000))).toEqual({
      empty: false,
      expiresAt: 1_900_000_000_000,
    })
    expect(describeWebSessionState(signedInState())).toEqual({ empty: false })
    expect(describeWebSessionState({ unexpected: true })).toEqual({
      empty: true,
    })
    expect(parseWebSessionState(signedInState())).toEqual(signedInState())
  })

  test('restores localStorage only on a matching origin', () => {
    const script = localStorageRestoreScript([
      {
        origin: 'https://example.test',
        localStorage: [{ name: 'token', value: canaryToken }],
      },
      { origin: 'https://empty.test', localStorage: [] },
    ])

    expect(script).toContain('"https://example.test"')
    expect(script).not.toContain('https://empty.test')
    expect(script).toContain('location.origin')
  })
})

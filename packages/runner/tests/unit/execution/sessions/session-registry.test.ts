import { describe, expect, test } from 'vitest'
import {
  createSessionCipher,
  createSessionRegistry,
  sessionAdditionalData,
} from '../../../../index'

const aad = sessionAdditionalData({
  projectKey: 'project',
  sessionName: 'admin',
  profileId: 'web',
  setupScenarioRevision: 'revision',
  targetConfigurationFingerprint: 'fingerprint',
})

describe('session cipher', () => {
  test('round-trips state and uses a fresh IV per seal', async () => {
    const cipher = await createSessionCipher()
    const canary = `canary-${crypto.randomUUID()}`
    const first = await cipher.seal({ cookies: [canary] }, aad)
    const second = await cipher.seal({ cookies: [canary] }, aad)
    expect(first.iv).not.toBe(second.iv)
    expect(first.ciphertext).not.toBe(second.ciphertext)
    expect(JSON.stringify(first)).not.toContain(canary)
    expect(await cipher.open(first, aad)).toEqual({ cookies: [canary] })
  })

  test('rejects tampered ciphertext, a wrong AAD, and a different key', async () => {
    const cipher = await createSessionCipher()
    const sealed = await cipher.seal({ value: 1 }, aad)
    const bytes = Buffer.from(sealed.ciphertext, 'base64')
    bytes[0] = (bytes[0] ?? 0) ^ 0xff
    await expect(
      cipher.open({ ...sealed, ciphertext: bytes.toString('base64') }, aad),
    ).rejects.toThrow('could not be decrypted')
    await expect(cipher.open(sealed, `${aad}:other`)).rejects.toThrow(
      'could not be decrypted',
    )
    const other = await createSessionCipher()
    await expect(other.open(sealed, aad)).rejects.toThrow(
      'could not be decrypted',
    )
  })

  test('accepts only 256-bit raw keys', async () => {
    await expect(
      createSessionCipher({ key: new Uint8Array(16) }),
    ).rejects.toThrow('256 bits')
    const key = crypto.getRandomValues(new Uint8Array(32))
    const left = await createSessionCipher({ key })
    const right = await createSessionCipher({ key })
    expect(await right.open(await left.seal({ ok: true }, aad), aad)).toEqual({
      ok: true,
    })
  })
})

function captureInput(state: { value: string }, empty = false) {
  return {
    state,
    additionalData: aad,
    adapterKind: 'web',
    description: { empty },
  }
}

const key = { name: 'admin', profileId: 'web' }

function notReleased(): void {}

describe('session registry', () => {
  test('single-flights ten concurrent acquisitions behind one setup', async () => {
    const registry = createSessionRegistry()
    let setups = 0
    let release: () => void = notReleased
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const setup = registry.runSetup(key, async (capture) => {
      setups++
      await gate
      await capture(captureInput({ value: 'state' }))
      return 'passed'
    })
    const acquisitions = Array.from({ length: 10 }, () =>
      registry.acquire(key, async () => {
        throw new Error('must not refresh')
      }),
    )
    release()
    expect(await setup).toBe('passed')
    const acquired = await Promise.all(acquisitions)
    expect(setups).toBe(1)
    for (const acquisition of acquired) {
      expect(acquisition.kind).toBe('restore')
      if (acquisition.kind === 'restore') {
        expect(await acquisition.open()).toEqual({ value: 'state' })
      }
    }
  })

  test('reports the setup state when the setup did not pass', async () => {
    const registry = createSessionRegistry()
    await registry.runSetup(key, async () => 'failed')
    expect(await registry.acquire(key, async () => 'passed')).toEqual({
      kind: 'unavailable',
      setupState: 'failed',
    })
  })

  test('refreshes once when the captured session is older than maxAgeMinutes', async () => {
    let current = Date.parse('2026-01-01T00:00:00.000Z')
    const registry = createSessionRegistry({
      now: () => new Date(current),
      maxAgeMinutes: () => 5,
    })
    await registry.runSetup(key, async (capture) => {
      await capture(captureInput({ value: 'first' }))
      return 'passed'
    })
    current += 6 * 60_000
    let refreshes = 0
    const refresh = async (
      capture: Parameters<Parameters<typeof registry.runSetup>[1]>[0],
    ) => {
      refreshes++
      await capture(captureInput({ value: 'second' }))
      return 'passed' as const
    }
    const acquired = await Promise.all([
      registry.acquire(key, refresh),
      registry.acquire(key, refresh),
      registry.acquire(key, refresh),
    ])
    expect(refreshes).toBe(1)
    for (const acquisition of acquired) {
      if (acquisition.kind !== 'restore') throw new Error('expected restore')
      expect(await acquisition.open()).toEqual({ value: 'second' })
    }
  })

  test('refreshes a session that holds no cookie and no stored item', async () => {
    const registry = createSessionRegistry()
    await registry.runSetup(key, async (capture) => {
      await capture(captureInput({ value: 'empty' }, true))
      return 'passed'
    })
    let refreshes = 0
    const acquisition = await registry.acquire(key, async (capture) => {
      refreshes++
      await capture(captureInput({ value: 'signed-in' }))
      return 'passed'
    })
    expect(refreshes).toBe(1)
    if (acquisition.kind !== 'restore') throw new Error('expected restore')
    expect(await acquisition.open()).toEqual({ value: 'signed-in' })
  })

  test('returns cancelled when the wait is aborted', async () => {
    const registry = createSessionRegistry()
    void registry.runSetup(key, () => new Promise(() => {}))
    const controller = new AbortController()
    const acquisition = registry.acquire(
      key,
      async () => 'passed',
      controller.signal,
    )
    controller.abort()
    expect(await acquisition).toEqual({ kind: 'cancelled' })
  })

  test('rejects an acquisition without a scheduled setup', async () => {
    await expect(
      createSessionRegistry().acquire(key, async () => 'passed'),
    ).rejects.toThrow('has no setup Scenario scheduled')
  })
})

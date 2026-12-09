import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveLocalProjectStorage } from '@pickle-spec/runner'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { PickleConfig } from '../../../src/configuration/config'
import { acquireExplorationLock } from '../../../src/explore/exploration-lock'
import {
  ExplorationStartError,
  startExploration,
} from '../../../src/explore/exploration-start'

let home: string
let root: string
let previousHome: string | undefined

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'pickle-explore-start-home-'))
  root = await mkdtemp(join(tmpdir(), 'pickle-explore-start-project-'))
  previousHome = process.env.PICKLE_HOME
  process.env.PICKLE_HOME = home
})

afterEach(async () => {
  if (previousHome === undefined) delete process.env.PICKLE_HOME
  else process.env.PICKLE_HOME = previousHome
  await Promise.all([
    rm(home, { recursive: true, force: true }),
    rm(root, { recursive: true, force: true }),
  ])
})

function config(baseUrl: string): PickleConfig {
  return {
    schemaVersion: 1,
    executionTargetProfiles: { web: { adapter: 'web', web: { baseUrl } } },
  }
}

async function refusal(
  promise: Promise<unknown>,
): Promise<ExplorationStartError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ExplorationStartError) return error
    throw error
  }
  throw new Error('The start was not refused')
}

describe('exploration lock', () => {
  test('one holder at a time; release frees it; a dead holder is replaced', async () => {
    const first = await acquireExplorationLock(root)
    expect(first).toBeDefined()
    expect(await acquireExplorationLock(root)).toBeUndefined()
    await first?.release()
    const second = await acquireExplorationLock(root)
    expect(second).toBeDefined()
    // Releasing an old claim never frees someone else's.
    await first?.release()
    expect(await acquireExplorationLock(root)).toBeUndefined()
    await second?.release()

    const path = join(
      resolveLocalProjectStorage(root).projectDirectory,
      'exploration.lock',
    )
    await mkdir(join(path, '..'), { recursive: true })
    // A process id that is not running.
    await Bun.write(path, JSON.stringify({ pid: 2 ** 22 + 7, token: 'old' }))
    const replaced = await acquireExplorationLock(root)
    expect(replaced).toBeDefined()
    await replaced?.release()
  })
})

describe('startExploration (Studio and MCP)', () => {
  test('refuses a remote base URL with no override, before any run', async () => {
    const refused = await refusal(
      startExploration({
        root,
        config: config('https://shop.example.com'),
        request: { goal: 'cart' },
      }),
    )
    expect(refused.reason).toBe('remote')
    expect(refused.message).toContain('not a local address')
    expect(
      await Bun.file(resolveLocalProjectStorage(root).runIndexPath).exists(),
    ).toBe(false)
  })

  test('refuses while another exploration holds the project slot', async () => {
    const held = await acquireExplorationLock(root)
    try {
      const refused = await refusal(
        startExploration({
          root,
          config: config('http://127.0.0.1:4000'),
          request: {},
        }),
      )
      expect(refused.reason).toBe('busy')
    } finally {
      await held?.release()
    }
  })

  test('refuses out-of-range budgets, bad session names, and option-like refs', async () => {
    const local = config('http://localhost:4000')
    for (const request of [
      { maxSteps: 0 },
      { maxSteps: 101 },
      { timeoutMs: 10 },
      { session: '../admin' },
      { changedSince: '--output=x' },
      { profile: 'missing' },
    ]) {
      const refused = await refusal(
        startExploration({ root, config: local, request }),
      )
      expect(refused.reason).toBe('invalid')
    }
  })

  test('refuses a ref that names no commit before creating a run', async () => {
    const refused = await refusal(
      startExploration({
        root,
        config: config('http://localhost:4000'),
        request: { changedSince: 'main' },
      }),
    )
    expect(refused.reason).toBe('invalid')
    expect(refused.message).toContain('needs a git repository')
    expect(
      await Bun.file(resolveLocalProjectStorage(root).runIndexPath).exists(),
    ).toBe(false)
    // The failed start released the slot.
    const lock = await acquireExplorationLock(root)
    expect(lock).toBeDefined()
    await lock?.release()
  })
})

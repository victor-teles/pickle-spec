import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import {
  createExplorationGuard,
  explorationFocusPathLimit,
  explorationTurnInstruction,
  exploreWebApplication,
  isLoopbackUrl,
  type WebAutomation,
  type WebExplorationTurnDraft,
  type WebExplorationTurnRequest,
  type WebObservedAction,
} from '../../../index'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function screenshotDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pickle-explore-'))
  directories.push(directory)
  return join(directory, 'screens')
}

interface ScriptedAutomation extends WebAutomation {
  requests: WebExplorationTurnRequest[]
  acted: string[]
  navigated: string[]
}

function scripted(
  turns: WebExplorationTurnDraft[],
  options: {
    observe?: (prompt: string) => WebObservedAction[]
    location?: () => string
    hang?: boolean
  } = {},
): ScriptedAutomation {
  const requests: WebExplorationTurnRequest[] = []
  const acted: string[] = []
  const navigated: string[] = []
  let index = 0
  return {
    requests,
    acted,
    navigated,
    async navigate(url) {
      navigated.push(url)
    },
    async observe(prompt) {
      return (
        options.observe?.(prompt) ?? [
          { description: prompt, handle: { selector: '#x', method: 'click' } },
        ]
      )
    },
    async act(action) {
      acted.push(action.description)
      return { success: true }
    },
    async verify() {
      return { meetsExpectation: true, actualState: '' }
    },
    async exploreTurn(request) {
      requests.push(request)
      if (options.hang) return new Promise(() => {})
      return turns[index++] ?? done
    },
    async summarizeTarget() {
      return {
        format: 'summary' as const,
        summary: '',
        location: options.location?.() ?? 'http://localhost:3000/',
      }
    },
    async screenshot() {
      return new Uint8Array([137, 80, 78, 71])
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async close() {},
  }
}

const done: WebExplorationTurnDraft = {
  pageSummary: 'Done',
  findings: [],
  done: true,
  nextAction: '',
}

type DraftFinding = WebExplorationTurnDraft['findings'][number]

const cartFinding: DraftFinding = {
  title: 'Cart count ignores the second notebook',
  severity: 'high',
  expected: 'The cart shows "2 items"',
  actual: 'The cart shows "1 item"',
}

function act(
  nextAction: string,
  findings: DraftFinding[] = [],
): WebExplorationTurnDraft {
  return { pageSummary: 'A page', findings, done: false, nextAction }
}

function click(description: string): WebObservedAction {
  return { description, handle: { selector: 'button', method: 'click' } }
}

const localGuard = createExplorationGuard({ remote: false })

test('records findings with steps to reproduce, screenshots, and two model calls per action', async () => {
  const automation = scripted([
    act('Add the notebook to the cart'),
    act('Add the notebook to the cart'),
    { ...done, findings: [cartFinding] },
  ])
  const result = await exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    goal: 'cart',
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(result.stopReason).toBe('agent-done')
  expect(result.inferenceCount).toBe(5)
  expect(result.steps.map((step) => [step.text, step.state])).toEqual([
    ['Open /', 'passed'],
    ['Add the notebook to the cart', 'passed'],
    ['Add the notebook to the cart', 'passed'],
  ])
  expect(result.steps.every((step) => step.screenshotPath)).toBe(true)
  expect(result.findings).toEqual([
    {
      id: 'f1',
      ...cartFinding,
      url: 'http://localhost:3000/',
      stepsToReproduce: [
        'Open /',
        'Add the notebook to the cart',
        'Add the notebook to the cart',
      ],
      stepIndex: 2,
    },
  ])
  expect(automation.requests[2]?.history).toEqual([
    'Did: Add the notebook to the cart',
    'Did: Add the notebook to the cart',
  ])
  expect(automation.requests[0]?.goal).toBe('cart')
  expect(automation.requests[0]?.baseUrl).toBe('http://localhost:3000')
})

test('changed paths reach every turn as a capped, names-only focus hint', async () => {
  const changed = Array.from(
    { length: 60 },
    (_, index) => `src/pages/page-${String(index).padStart(2, '0')}.tsx`,
  )
  const automation = scripted([act('Open the cart'), done])
  await exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    focusPaths: ['  ', 'x'.repeat(400), ...changed],
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(automation.requests).toHaveLength(2)
  for (const request of automation.requests) {
    expect(request.focusPaths).toEqual(
      changed.slice(0, explorationFocusPathLimit),
    )
  }
  const instruction = explorationTurnInstruction(
    requiredRequest(automation.requests[0]),
  )
  expect(instruction).toContain('Files changed recently (a hint')
  expect(instruction).toContain('explore elsewhere too')
  expect(instruction).toContain('- src/pages/page-00.tsx')
  expect(instruction).not.toContain('page-50.tsx')

  const unfocused = scripted([done])
  await exploreWebApplication({
    automation: unfocused,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(unfocused.requests[0]).not.toHaveProperty('focusPaths')
  expect(
    explorationTurnInstruction(requiredRequest(unfocused.requests[0])),
  ).not.toContain('Files changed recently')
})

function requiredRequest(
  request: WebExplorationTurnRequest | undefined,
): WebExplorationTurnRequest {
  if (!request) throw new Error('No exploration turn request was recorded')
  return request
}

test('an invalid model turn is a failed step, and repeated findings are reported once', async () => {
  const automation = scripted([
    {
      ...done,
      done: false,
      findings: [{ ...cartFinding, title: 'x'.repeat(400) }],
    },
    act('Open the cart', [cartFinding]),
    {
      ...done,
      findings: [
        { ...cartFinding, title: '  cart COUNT ignores the second notebook ' },
      ],
    },
  ])
  const result = await exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(result.steps[1]).toMatchObject({
    text: 'Read the page',
    state: 'failed',
  })
  expect(result.steps[1]?.message).toContain('not valid')
  expect(result.findings).toHaveLength(1)
  expect(automation.requests[2]?.reported).toEqual([cartFinding.title])
})

test('stops at the step limit and at the timeout', async () => {
  const automation = scripted([act('Click A'), act('Click B'), act('Click C')])
  const limited = await exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    maxSteps: 2,
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(limited.stopReason).toBe('max-steps')
  expect(automation.acted).toEqual(['Click A', 'Click B'])

  const timed = await exploreWebApplication({
    automation: scripted([], { hang: true }),
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    timeoutMs: 20,
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(timed.stopReason).toBe('timeout')
})

test('cancellation stops the exploration as cancelled', async () => {
  const controller = new AbortController()
  const automation = scripted([], { hang: true })
  const pending = exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    guard: localGuard,
    signal: controller.signal,
    screenshotDirectory: await screenshotDirectory(),
  })
  await Bun.sleep(5)
  controller.abort()
  expect((await pending).stopReason).toBe('cancelled')
})

test('the guard blocks irreversible actions and the model hears why', async () => {
  const automation = scripted([act('Delete my account'), done])
  const result = await exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(automation.acted).toEqual([])
  expect(result.steps[1]).toMatchObject({ state: 'blocked' })
  expect(automation.requests[1]?.history[0]).toMatch(/^Blocked/)
})

test('an action that leaves the application origin is undone', async () => {
  let away = false
  const automation = scripted([act('Open the partner site'), done], {
    location: () =>
      away ? 'https://partner.example/' : 'http://localhost:3000/',
  })
  const act0 = automation.act.bind(automation)
  automation.act = async (action, signal) => {
    away = true
    return act0(action, signal)
  }
  const navigate0 = automation.navigate.bind(automation)
  automation.navigate = async (url, signal) => {
    away = false
    return navigate0(url, signal)
  }
  await exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(automation.navigated).toEqual([
    'http://localhost:3000/',
    'http://localhost:3000/',
  ])
  expect(automation.requests[1]?.history.at(-1)).toContain(
    'returned to the start page',
  )
})

test('a factory without exploreTurn stops with an explained error', async () => {
  const automation = scripted([])
  delete automation.exploreTurn
  const result = await exploreWebApplication({
    automation,
    baseUrl: 'http://localhost:3000/',
    modelBaseUrl: 'http://localhost:3000',
    guard: localGuard,
    screenshotDirectory: await screenshotDirectory(),
  })
  expect(result.stopReason).toBe('error')
  expect(result.message).toContain('does not implement exploreTurn')
})

test('loopback detection and the remote submission rules', () => {
  expect(isLoopbackUrl('http://localhost:3000')).toBe(true)
  expect(isLoopbackUrl('http://shop.localhost')).toBe(true)
  expect(isLoopbackUrl('http://127.0.0.1:8080/app')).toBe(true)
  expect(isLoopbackUrl('http://[::1]:3000')).toBe(true)
  expect(isLoopbackUrl('https://staging.example.com')).toBe(false)
  expect(isLoopbackUrl('http://localhost.example.com')).toBe(false)
  expect(isLoopbackUrl('not a url')).toBe(false)

  const remote = createExplorationGuard({ remote: true })
  expect(remote('Add to cart', click('Add to cart button')).allowed).toBe(true)
  expect(remote('Save the profile', click('Save button')).allowed).toBe(false)
  expect(
    remote('Search', {
      description: 'Search field',
      handle: { selector: 'input', method: 'press', arguments: ['Enter'] },
    }).allowed,
  ).toBe(false)
  expect(
    remote('Type an update', {
      description: 'Status field',
      handle: { selector: 'input', method: 'fill', arguments: ['hello'] },
    }).allowed,
  ).toBe(true)
  expect(localGuard('Save the profile', click('Save button')).allowed).toBe(
    true,
  )
  expect(localGuard('Pay now', click('Pay button')).allowed).toBe(false)
  expect(
    localGuard('Open menu', {
      description: 'Menu',
      handle: { selector: '#log-out', method: 'click' },
    }).allowed,
  ).toBe(false)
})

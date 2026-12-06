import { z } from 'zod'
import { testRunManifestSchema } from '@pickle-spec/runner'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type ExecutionCacheEnvelope,
  type ExecutionCachePayloadValidator,
  openLocalExecutionCache,
  resolveLocalProjectStorage,
  serializeExecutionCacheEnvelope,
} from '@pickle-spec/runner'
import type { Browser, Locator, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { requiredValue } from '../../../src/required-value'
import { StudioBrowserFixture } from '../support/studio-browser-fixture'
import { registerStudioHardeningTests } from '../support/studio-hardening-suite'

const historyIndexSchema = z.object({
  runs: z.array(
    z.object({
      id: z.string(),
      finishedAt: z.string().optional(),
      specificationUris: z.array(z.string()),
      state: z.string(),
    }),
  ),
  activeRunIds: z.array(z.string()),
})

type TextReportResponse = {
  body: string
  contentDisposition: string | null
  contentType: string | null
}

type ElementBox = {
  height: number
  width: number
  x: number
  y: number
}

type MonacoEditorHost = {
  monaco?: {
    editor: {
      getEditors: () => Array<{
        getValue: () => string
        setValue: (value: string) => void
        focus: () => void
        setPosition: (position: { lineNumber: number; column: number }) => void
        getModel: () => {
          getLineCount: () => number
          getLineMaxColumn: (lineNumber: number) => number
        } | null
        trigger: (
          source: string,
          handlerId: string,
          payload: z.core.util.JSONType | undefined,
        ) => void
      }>
    }
  }
}

declare global {
  var monaco: MonacoEditorHost['monaco']
}

async function waitForFile(path: string): Promise<void> {
  const deadline = Date.now() + 20_000
  while (!(await Bun.file(path).exists())) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${path}`)
    await Bun.sleep(25)
  }
}

async function waitForFileText(path: string, expected: string): Promise<void> {
  const deadline = Date.now() + 20_000
  while (
    !(await Bun.file(path).exists()) ||
    !(await Bun.file(path).text()).includes(expected)
  ) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${expected} in ${path}`)
    }
    await Bun.sleep(25)
  }
}

async function expectBusyRunControl(page: Page, name: string) {
  const control = page.getByRole('button', { name: /^Run all / })
  await control.waitFor()
  expect(await control.isDisabled(), `${name} should be disabled`).toBe(true)
}

function workbenchRail(page: Page): Locator {
  return page
    .getByRole('tablist', { name: 'Specifications workbench rail' })
    .locator('xpath=ancestor::aside')
}

async function showWorkbenchDetails(page: Page): Promise<void> {
  const hideDetails = page.getByRole('button', { name: 'Hide Right sidebar' })
  if (await hideDetails.isVisible()) return
  const showDetails = page.getByRole('button', { name: 'Show Right sidebar' })
  await showDetails.waitFor()
  await showDetails.click()
  await hideDetails.waitFor()
}

async function runSpecification(page: Page): Promise<void> {
  await showWorkbenchDetails(page)
  const runSelected = page.getByRole('button', { name: 'Run Specification' })
  if (await runSelected.isVisible()) {
    await runSelected.click()
    return
  }
  await page.getByRole('button', { name: 'Run all Specifications' }).click()
}

async function editSpecification(page: Page): Promise<void> {
  await showWorkbenchDetails(page)
  await page.getByRole('button', { name: 'Edit Specification' }).click()
}

function scenarioResult(page: Page, name: string): Locator {
  const pattern = name
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return workbenchRail(page).getByRole('button', {
    name: new RegExp(pattern),
  })
}

function runningResults(page: Page): Locator {
  return workbenchRail(page)
    .locator('button[aria-pressed]')
    .filter({ hasText: 'running' })
}

async function requiredBoundingBox(locator: Locator): Promise<ElementBox> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected a rendered element box')
  return box
}

function expectContainedBox(container: ElementBox, content: ElementBox) {
  expect(content.x).toBeGreaterThanOrEqual(container.x)
  expect(content.x + content.width).toBeLessThanOrEqual(
    container.x + container.width,
  )
}

async function expectSpecificationAccordionLayout(
  page: Page,
  catalog: Locator,
) {
  const checkoutPanel = catalog
    .getByRole('button', { name: /Checkout/ })
    .locator('xpath=ancestor::*[@data-slot="accordion-item"]')
    .locator('[data-slot="accordion-content"]')
  expectContainedBox(
    await requiredBoundingBox(checkoutPanel),
    await requiredBoundingBox(checkoutPanel.getByRole('list')),
  )

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Hide Left sidebar' }).waitFor()
  const searchTrigger = catalog.getByRole('button', { name: /Search/ })
  await searchTrigger.click()
  expect(await searchTrigger.getAttribute('aria-expanded')).toBe('true')
  const searchPanel = searchTrigger
    .locator('xpath=ancestor::*[@data-slot="accordion-item"]')
    .locator('[data-slot="accordion-content"]')
  await searchPanel.waitFor()

  expectContainedBox(
    await requiredBoundingBox(searchPanel),
    await requiredBoundingBox(searchPanel.getByRole('list')),
  )
  expect(
    await searchPanel.evaluate(
      (container) => container.scrollWidth <= container.clientWidth,
    ),
  ).toBe(true)
  const scenarioBox = await requiredBoundingBox(
    searchPanel.getByRole('button', {
      name: 'Query the catalog',
      exact: true,
    }),
  )
  expect(scenarioBox.width).toBeGreaterThanOrEqual(180)
}

async function startCacheRefresh(page: Page) {
  await page.keyboard.press('Meta+k')
  const palette = page.getByRole('dialog', { name: 'Studio commands' })
  await palette.waitFor()
  await palette
    .getByRole('option')
    .filter({ hasText: 'Refresh cache for Checkout' })
    .click()
}

async function waitForScenarioResult(page: Page, name: string) {
  await scenarioResult(page, name).first().waitFor({ timeout: 20_000 })
}

async function expectRunningStatusCleared(page: Page) {
  await workbenchRail(page)
    .getByRole('button', { name: 'Now running (0)' })
    .waitFor({ timeout: 20_000 })
}

async function openAttemptFromRunRow(row: Locator) {
  await row.getByRole('button', { name: /^Open run / }).click()
}

async function openRunDetailsFromRow(_page: Page, row: Locator) {
  await openAttemptFromRunRow(row)
}

async function saveExecutionTargetProfile(
  page: Page,
  profileId: string,
): Promise<void> {
  const responsePromise = page.waitForResponse(
    (candidateResponse) =>
      new URL(candidateResponse.url()).pathname === '/api/config' &&
      candidateResponse.request().method() === 'PUT',
  )
  await page
    .getByRole('button', { name: 'Save execution target profile' })
    .click()
  const response = await responsePromise
  await response.finished()
  if (!response.ok()) {
    throw new Error(`Profile update failed with status ${response.status()}`)
  }
  await page
    .getByRole('dialog')
    .filter({ hasText: 'Execution target profile saved' })
    .filter({ hasText: `${profileId} is ready for Test runs.` })
    .last()
    .waitFor({ timeout: 10_000 })
}

describe('Studio browser seam', () => {
  const fixture = new StudioBrowserFixture()
  const createStudioProject = fixture.createProject.bind(fixture)
  const startStudio = fixture.start.bind(fixture)
  let browser: Browser

  beforeAll(async () => {
    await fixture.setup()
    browser = fixture.browser
  }, 120_000)

  afterAll(async () => {
    await fixture.teardown()
  }, 15_000)

  registerStudioHardeningTests(fixture)

  test('pickle studio starts a local application and opens the configured project', async () => {
    const project = await createStudioProject('opened-project')
    await Bun.write(
      join(project, 'features', 'search.feature'),
      `@pickle:id:specsearchaaaaaaa @pickle:state:active
Feature: Search
  @pickle:id:scnquerybbbbbbbb
  Scenario: Query the catalog
    Then results are shown`,
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      expect(
        await page.evaluate(async () => (await fetch('/api/plans')).status),
      ).toBe(404)
      expect(
        await page.getByText('opened-project', { exact: true }).textContent(),
      ).toBe('opened-project')
      expect(
        await page
          .getByRole('button', { name: 'Specifications', exact: true })
          .count(),
      ).toBe(1)
      expect(
        await page.getByRole('button', { name: 'Runs', exact: true }).count(),
      ).toBe(1)
      expect(await page.getByRole('button', { name: 'History' }).count()).toBe(
        0,
      )
      expect(
        await page.getByRole('button', { name: 'View runs' }).count(),
      ).toBe(0)
      expect(await page.getByRole('button', { name: 'Settings' }).count()).toBe(
        1,
      )
      expect(
        await page
          .getByRole('button', { name: 'Settings', disabled: true })
          .count(),
      ).toBe(0)
      expect(
        await page.getByRole('status').filter({ hasText: 'Ready' }).count(),
      ).toBe(0)
      const catalog = workbenchRail(page)
      expect(
        await catalog.getByRole('button', { name: /Checkout/ }).count(),
      ).toBe(1)
      expect(
        await catalog.getByRole('button', { name: /Search/ }).count(),
      ).toBe(1)
      expect(
        await catalog.getByRole('tab', { name: 'Specifications' }).count(),
      ).toBe(1)
      expect(await catalog.getByRole('tab', { name: 'Queue' }).count()).toBe(1)
      expect(
        await catalog
          .getByRole('tab', { name: 'Specifications' })
          .getAttribute('aria-selected'),
      ).toBe('true')
      expect(
        await catalog
          .getByRole('tab', { name: 'Queue' })
          .getAttribute('aria-selected'),
      ).toBe('false')
      expect(
        await page.getByRole('heading', { name: 'Browser preview' }).count(),
      ).toBe(0)
      expect(
        await page.getByRole('heading', { name: 'Checkout', level: 2 }).count(),
      ).toBe(1)
      expect(
        await page
          .getByRole('group', { name: 'Run controls' })
          .getByRole('button', { name: 'Run Specification' })
          .count(),
      ).toBe(1)
      expect(
        await page.getByRole('button', { name: 'Show Right sidebar' }).count(),
      ).toBe(1)
      expect(
        await catalog
          .getByRole('button', { name: 'Run Scenario Pay for the order' })
          .count(),
      ).toBe(1)
      expect(
        await catalog
          .getByRole('button', { name: 'Run all Specifications' })
          .count(),
      ).toBe(1)
      expect(new URL(url).hostname).toBe('127.0.0.1')
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('keeps Scenarios fitted inside their Specification accordion', async () => {
    const project = await createStudioProject('scenario-table-layout')
    await Bun.write(
      join(project, 'features', 'search.feature'),
      `@pickle:id:specsearchaaaaaaa @pickle:state:active
Feature: Search
  @pickle:id:scnquerybbbbbbbb
  Scenario: Query the catalog
    Then results are shown`,
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const catalog = workbenchRail(page)
      await catalog.waitFor()
      await expectSpecificationAccordionLayout(page, catalog)
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('the workbench starts one Scenario and shows its first green run', async () => {
    const project = await createStudioProject('first-green-run')
    const configPath = join(project, 'pickle.config.jsonc')
    const config = await Bun.file(configPath).json()
    await Bun.write(
      configPath,
      JSON.stringify({
        ...config,
        executionTargetProfiles: {
          firefox: { adapter: 'custom' },
        },
      }),
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page
        .getByRole('heading', { name: 'Run your first green Scenario' })
        .waitFor()
      await page.getByRole('button', { name: 'Run first Scenario' }).click()
      await waitForScenarioResult(page, 'Pay for the order firefox passed')
      await page
        .getByRole('heading', { name: 'Run your first green Scenario' })
        .waitFor({ state: 'hidden' })

      const index = historyIndexSchema.parse(
        await page.evaluate(async () => (await fetch('/api/runs')).json()),
      )
      expect(index.runs).toHaveLength(1)
      expect(index.runs[0]?.specificationUris).toEqual([
        'features/checkout.feature',
      ])
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('the workbench explains blocked first-run setup and opens Settings', async () => {
    const project = await createStudioProject('first-run-blocked')
    await Bun.write(
      join(project, 'pickle.config.jsonc'),
      JSON.stringify({
        schemaVersion: 1,
        specifications: 'features/**/*.feature',
        executionTargetProfiles: {
          web: {
            adapter: 'web',
            web: {
              baseUrl: 'https://example.com',
              browser: {
                environment: 'local',
                modelName: 'anthropic/claude-sonnet-4-6',
                headless: true,
              },
            },
          },
        },
      }),
    )
    const { child, url } = await startStudio(project, {
      ANTHROPIC_API_KEY: '',
      GEMINI_API_KEY: '',
      GOOGLE_API_KEY: '',
      GOOGLE_GENERATIVE_AI_API_KEY: '',
      OPENAI_API_KEY: '',
    })
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page
        .getByRole('heading', { name: 'Run your first green Scenario' })
        .waitFor()
      await page.getByText('Setup needed', { exact: true }).waitFor()
      const credentialReason =
        'Store ANTHROPIC_API_KEY in Settings → Credentials, or set it in .env, before a web test run'
      await page
        .getByLabel('First-run readiness')
        .getByText(credentialReason, { exact: true })
        .waitFor()
      const blockedRun = page
        .getByRole('group', { name: 'Run controls' })
        .getByRole('button', { name: 'Run Specification' })
      expect(await blockedRun.isDisabled()).toBe(true)
      const reasonId = await blockedRun.getAttribute('aria-describedby')
      expect(reasonId).toBeTruthy()
      expect(await page.locator(`[id="${reasonId}"]`).textContent()).toContain(
        credentialReason,
      )
      await page.getByRole('button', { name: 'Open Settings' }).click()
      await page
        .getByRole('heading', { name: 'Credentials', exact: true })
        .waitFor()
      await page.waitForURL(/\/settings#credential-key$/)
      await page.waitForFunction(
        () => globalThis.document.activeElement?.id === 'credential-key',
      )
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('opens the workbench with Specifications visible and details closed', async () => {
    const project = await createStudioProject('workbench-default-panels')
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const rail = workbenchRail(page)
      await rail.getByRole('tab', { name: 'Specifications' }).waitFor()
      expect(
        await rail
          .getByRole('tab', { name: 'Specifications' })
          .getAttribute('aria-selected'),
      ).toBe('true')
      expect(
        await page.getByRole('button', { name: 'Show Right sidebar' }).count(),
      ).toBe(1)
      expect(
        await page.getByRole('button', { name: 'Run Specification' }).count(),
      ).toBe(1)
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio command palette navigates, selects a run target, and starts contextual work', async () => {
    const project = await createStudioProject('command-palette')
    await Bun.write(
      join(project, 'features', 'search.feature'),
      `@pickle:id:specsearchaaaaaaa @pickle:state:active
Feature: Search
  @pickle:id:scnquerybbbbbbbb
  Scenario: Query the catalog
    Then results are shown`,
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page.getByRole('heading', { name: 'Checkout', level: 2 }).waitFor()

      await page.keyboard.press('Meta+k')
      const palette = page.getByRole('dialog', { name: 'Studio commands' })
      const search = page.locator('[data-slot="command-input"]')
      await palette.waitFor()
      await search.fill('query catalog')
      await palette
        .getByRole('option')
        .filter({ hasText: 'Query the catalog' })
        .click()

      await page.getByRole('heading', { name: 'Search', level: 2 }).waitFor()

      const trigger = page.getByRole('button', {
        name: 'Open Studio commands',
      })
      await trigger.click()
      expect(await search.inputValue()).toBe('')
      await page.keyboard.press('Escape')
      await expect
        .poll(() => trigger.evaluate((element) => element.matches(':focus')))
        .toBe(true)

      await page.keyboard.press('Control+k')
      await search.fill('profile firefox')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')

      await page.keyboard.press('Meta+k')
      await search.fill('run scenario query')
      const runRequestPromise = page.waitForRequest(
        (candidateRequest) =>
          new URL(candidateRequest.url()).pathname === '/api/runs' &&
          candidateRequest.method() === 'POST',
      )
      const runResponsePromise = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/runs' &&
          response.request().method() === 'POST',
      )
      await palette
        .getByRole('option')
        .filter({ hasText: 'Run Scenario Query the catalog' })
        .click()
      const runRequest = await runRequestPromise
      expect(runRequest.postDataJSON()).toEqual({
        paths: ['features/search.feature'],
        profiles: ['firefox'],
        scenarioId: 'scnquerybbbbbbbb',
      })
      const runResponse = await runResponsePromise
      const started = z
        .object({ id: z.string() })
        .parse(await runResponse.json())

      await page.keyboard.press('Meta+k')
      await search.fill('all profiles')
      const allProfiles = palette.getByRole('option', { name: 'All profiles' })
      await allProfiles.click()
      await palette.waitFor({ state: 'hidden' })

      await page.keyboard.press('Meta+k')
      await search.fill('all profiles')
      await allProfiles.waitFor()
      await expect
        .poll(() => allProfiles.getAttribute('aria-current'))
        .toBe('true')
      await page.keyboard.press('Escape')

      await page.keyboard.press('Meta+k')
      await search.fill(started.id)
      await palette
        .getByRole('option', { name: new RegExp(started.id) })
        .click()
      const startedRunPath = `/runs/${encodeURIComponent(started.id)}`
      await page.waitForURL((current) => current.pathname === startedRunPath)
      expect(new URL(page.url()).pathname).toBe(startedRunPath)

      await page.keyboard.press('Meta+k')
      await search.fill('Specification Checkout')
      await palette
        .getByRole('option')
        .filter({ hasText: 'features/checkout.feature' })
        .click()
      const catalog = workbenchRail(page)
      await catalog.getByRole('tab', { name: 'Specifications' }).click()
      await catalog.getByRole('button', { name: /^Checkout\s+\d+$/ }).waitFor()
      expect(new URL(page.url()).pathname).toBe(
        '/specifications/speccheckaaaaaaaa',
      )
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio submits an explicit contextual cache refresh request through Cmd+K', async () => {
    const project = await createStudioProject('refresh-cache')
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page.getByRole('heading', { name: 'Checkout', level: 2 }).waitFor()
      expect(
        await page.getByRole('button', { name: 'Refresh cache' }).count(),
      ).toBe(0)
      const requestPromise = page.waitForRequest(
        (candidateRequest) =>
          new URL(candidateRequest.url()).pathname === '/api/runs' &&
          candidateRequest.method() === 'POST',
      )
      await startCacheRefresh(page)
      const request = await requestPromise

      expect(request.postDataJSON()).toEqual({
        paths: ['features/checkout.feature'],
        refreshCache: true,
      })
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 30_000)

  test('Studio refreshes adaptively and atomically publishes a replacement cache revision', async () => {
    const project = await createStudioProject('refresh-cache-lifecycle')
    const cacheRoot = join(fixture.workspace, 'refresh-cache-root')
    const blockRefresh = join(project, 'block-refresh')
    const refreshStarted = join(project, 'refresh-started')
    const releaseRefresh = join(project, 'release-refresh')
    const payloadVersion = join(project, 'payload-version')
    const configPath = join(project, 'pickle.config.jsonc')
    const config = await Bun.file(configPath).json()
    await Bun.write(
      configPath,
      JSON.stringify({
        ...config,
        applicationRevision: 'app-1',
        executionTargetProfiles: {
          deterministic: { adapter: 'custom' },
        },
      }),
    )
    await Bun.write(payloadVersion, 'v1')
    await Bun.write(
      join(project, 'pickle.extensions.ts'),
      `
export default {
  adapter: {
    executionCache: {
      adapterKind: 'studio-refresh-test',
      adapterCacheSchemaVersion: '1',
      targetConfigurationFingerprint: 'target-1',
      parse(payload) {
        if (!payload || typeof payload !== 'object') return undefined
        if (!Array.isArray(payload.operations)) return undefined
        return payload
      },
      prefixStepCount(payload) {
        return payload.operations.length
      },
    },
    async openSession(input) {
      return {
        async executeStep(_step, signal) {
          if (
            input.mode === 'adaptive' &&
            await Bun.file(${JSON.stringify(blockRefresh)}).exists()
          ) {
            await Bun.write(${JSON.stringify(refreshStarted)}, 'started')
            while (!(await Bun.file(${JSON.stringify(releaseRefresh)}).exists())) {
              if (signal?.aborted) {
                throw new DOMException('Scenario cancelled', 'AbortError')
              }
              await Bun.sleep(10)
            }
          }
          return { state: 'passed', resolvedActions: [] }
        },
        async complete() {
          return {
            inferenceCount: input.mode === 'adaptive' ? 1 : 0,
            replayRepresentation: {
              cacheable: true,
              adapterPayload: {
                operations: [await Bun.file(${JSON.stringify(payloadVersion)}).text()],
              },
              requiredVariables: [],
            },
          }
        },
        async close() {},
      }
    },
  },
}
`,
    )
    const cache = await openLocalExecutionCache({
      projectRoot: project,
      cacheRoot,
    })
    const { child, url } = await startStudio(project, {
      PICKLE_CACHE_ROOT: cacheRoot,
    })
    const page = await browser.newPage()
    try {
      let readinessRequestCount = 0
      await page.route('**/api/run-readiness', async (route) => {
        readinessRequestCount += 1
        if (readinessRequestCount === 2) await Bun.sleep(200)
        await route.continue()
      })
      await page.goto(url)
      const running = runningResults(page)
      await runSpecification(page)
      await waitForScenarioResult(
        page,
        'Complete a purchase deterministic passed',
      )
      await expectRunningStatusCleared(page)
      const before = (await cache.inspect())[0]
      expect(before).toBeDefined()
      if (!before) throw new Error('Initial cache revision was not published')
      const beforeSource = await cache.read(before.key)
      expect(beforeSource).toContain('v1')

      await Bun.write(payloadVersion, 'v2')
      await Bun.write(blockRefresh, 'block')
      await startCacheRefresh(page)
      await running.waitFor()
      await waitForScenarioResult(
        page,
        'Pay for the order deterministic running',
      )
      await waitForFile(refreshStarted)
      const during = (await cache.inspect()).find(
        (entry) => entry.payloadDigest === before.payloadDigest,
      )
      expect(during?.sourceRunId).toBe(before.sourceRunId)
      expect(await cache.read(before.key)).toBe(beforeSource)

      await Bun.write(releaseRefresh, 'release')
      await waitForScenarioResult(
        page,
        'Pay for the order deterministic passed',
      )
      await expectRunningStatusCleared(page)
      await expect
        .poll(async () => {
          const refreshed = (await cache.inspect()).find(
            (entry) => entry.key.scenarioId === before.key.scenarioId,
          )
          return refreshed?.sourceRunId
        })
        .not.toBe(before.sourceRunId)
      const after = (await cache.inspect()).find(
        (entry) => entry.key.scenarioId === before.key.scenarioId,
      )
      expect(after?.sourceRunId).not.toBe(before.sourceRunId)
      expect(await cache.read(before.key)).toContain('v2')

      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      await openRunDetailsFromRow(
        page,
        page
          .getByRole('table', { name: 'Test run history' })
          .getByRole('row')
          .nth(1),
      )
      await page.getByRole('table', { name: 'Test results' }).waitFor()
      await page
        .getByRole('button', { name: 'Execution details', exact: true })
        .first()
        .click()
      expect(await page.getByText('adaptive').count()).toBeGreaterThan(0)
      expect(await page.getByText('refresh').count()).toBeGreaterThan(0)
      expect(await page.getByText('3 inferences').count()).toBeGreaterThan(0)
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Settings inspects metadata and confirms clearing the local Execution cache', async () => {
    const project = await createStudioProject('execution-cache-settings')
    const cacheRoot = join(fixture.workspace, 'execution-cache-root')
    const configPath = join(project, 'pickle.config.jsonc')
    const config = await Bun.file(configPath).json()
    await Bun.write(
      configPath,
      JSON.stringify({ ...config, cache: { maxBytes: 4_096 } }),
    )
    const cache = await openLocalExecutionCache({
      projectRoot: project,
      cacheRoot,
    })
    type CachePayload = { operation: 'fill'; variable: string }
    const validator: ExecutionCachePayloadValidator<CachePayload> = {
      adapterKind: 'test',
      adapterCacheSchemaVersion: 'test.1',
      parse(payload) {
        return z
          .object({ operation: z.literal('fill'), variable: z.string() })
          .parse(payload)
      },
      prefixStepCount() {
        return 1
      },
    }
    const envelope: ExecutionCacheEnvelope<CachePayload> = {
      schemaVersion: 1,
      key: {
        projectKey: cache.projectKey,
        scenarioId: 'scenario-checkout',
        scenarioRevision: 'scenario-v1',
        executionTargetProfileId: 'chrome',
        targetConfigurationFingerprint: 'target-v1',
        applicationRevision: 'application-v1',
        adapterKind: 'test',
        adapterCacheSchemaVersion: 'test.1',
      },
      requiredVariables: ['runtime_password'],
      adapterPayload: { operation: 'fill', variable: 'runtime_password' },
    }
    await cache.write(serializeExecutionCacheEnvelope(envelope, validator), {
      sourceRunId: 'run-1',
      evaluationInferenceCount: 1,
    })

    const { child, url } = await startStudio(project, {
      PICKLE_CACHE_ROOT: cacheRoot,
    })
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page.getByRole('button', { name: 'Settings' }).click()
      const revisions = page.getByRole('table', {
        name: 'Execution cache revisions',
      })
      await revisions.waitFor()
      const text = await revisions.textContent()
      expect(text).toContain('scenario-checkout')
      expect(text).toContain('scenario-v1')
      expect(text).toContain('application-v1')
      expect(text).toContain('test.1')
      expect(text).toContain('chrome')
      expect(text).toContain('0')
      expect(await page.textContent('body')).not.toContain('runtime_password')
      expect(await page.textContent('body')).not.toContain('adapterPayload')

      await page.route('**/api/execution-cache', async (route) => {
        if (route.request().method() === 'DELETE') {
          await route.fulfill({ status: 500, body: 'Cache clear failed' })
          return
        }
        await route.continue()
      })
      await page.getByRole('button', { name: 'Clear Execution cache' }).click()
      const confirmation = page.getByRole('dialog', {
        name: 'Clear Execution cache?',
      })
      await confirmation.waitFor()
      await confirmation.getByRole('button', { name: 'Clear cache' }).click()
      await confirmation
        .getByRole('alert')
        .filter({ hasText: 'Cache clear failed' })
        .waitFor()
      expect(await confirmation.isVisible()).toBe(true)

      await page.unroute('**/api/execution-cache')
      await confirmation.getByRole('button', { name: 'Clear cache' }).click()
      await page
        .getByRole('status')
        .filter({ hasText: 'No cached replay revisions' })
        .waitFor()
      await page
        .getByRole('dialog')
        .filter({ hasText: 'Execution cache cleared' })
        .filter({ hasText: 'Cleared 1 cache revision.' })
        .waitFor()
      expect(await cache.inspect()).toEqual([])
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 30_000)

  test('Settings exposes accessible cache loading, error, retry, and empty states', async () => {
    const project = await createStudioProject('execution-cache-states')
    const { child, url } = await startStudio(project, {
      PICKLE_CACHE_ROOT: join(fixture.workspace, 'empty-cache-root'),
    })
    const page = await browser.newPage()
    const { promise: requestGate, resolve: releaseRequest } =
      Promise.withResolvers<void>()
    try {
      await page.route('**/api/execution-cache', async (route) => {
        await requestGate
        await route.fulfill({ status: 500, body: 'Cache inspection failed' })
      })
      await page.goto(url)
      await page.getByRole('button', { name: 'Settings' }).click()
      await page
        .getByRole('status')
        .filter({ hasText: 'Loading Execution cache' })
        .waitFor()
      releaseRequest()
      await page
        .getByRole('alert')
        .filter({ hasText: 'Cache inspection failed' })
        .waitFor()

      await page.unroute('**/api/execution-cache')
      await page.getByRole('button', { name: 'Retry' }).click()
      await page
        .getByRole('status')
        .filter({ hasText: 'No cached replay revisions' })
        .waitFor()
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 30_000)

  test('Studio starts a web test run and diagnoses live results', async () => {
    const project = await createStudioProject('live-diagnosis')
    const marker = join(project, 'step-started.txt')
    const gate = join(project, 'continue.txt')
    const { child, url } = await startStudio(project, {
      PICKLE_STUDIO_STEP_MARKER: marker,
      PICKLE_STUDIO_CONTINUE: gate,
    })
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await runSpecification(page)
      const running = runningResults(page)
      await running.waitFor()
      expect(await running.locator('[data-slot="spinner"]').count()).toBe(1)
      await expectBusyRunControl(page, 'Run Specification')
      await page.getByRole('button', { name: 'Cancel run' }).waitFor()
      await scenarioResult(page, 'Pay for the order chrome running').waitFor()
      expect(
        await scenarioResult(page, 'Pay for the order chrome running')
          .locator('[data-slot="spinner"]')
          .count(),
      ).toBe(1)
      expect(await finishedManifestCount(project)).toBe(0)
      await Bun.write(gate, 'continue')
      await waitForScenarioResult(page, 'Pay for the order chrome failed')
      await expectRunningStatusCleared(page)
      const failedResult = scenarioResult(
        page,
        'Pay for the order chrome failed',
      )
      expect(await failedResult.locator('svg').count()).toBe(1)
      const failedResults = workbenchRail(page)
        .locator('button[aria-pressed]')
        .filter({ hasText: 'failed' })
      expect(await failedResults.count()).toBe(1)
      expect(await failedResults.first().textContent()).toContain(
        'Pay for the order',
      )
      await page.getByRole('heading', { name: 'Checkout', level: 2 }).waitFor()
      await page
        .getByText('Pay for the order', { exact: true })
        .last()
        .waitFor()
      expect(
        await page
          .getByRole('tab', { name: 'Timeline' })
          .getAttribute('aria-selected'),
      ).toBe('true')
      const timeline = page.getByRole('list', { name: 'Execution timeline' })
      expect(await timeline.textContent()).toContain('Then payment is captured')
      expect(await timeline.textContent()).toContain('Click pay on chrome')
      expect(
        await page.getByRole('img', { name: 'Execution time ruler' }).count(),
      ).toBe(1)
      const selectedEntry = page.getByRole('region', {
        name: 'Selected timeline entry',
      })
      const selectedStep = timeline.getByRole('button', {
        name: /Step Then payment is captured/,
      })
      const resolvedAction = timeline.getByRole('button', {
        name: /Resolved action Click pay on chrome/,
      })
      await page.getByRole('tab', { name: 'Timeline' }).focus()
      for (let attempt = 0; attempt < 12; attempt += 1) {
        if (await selectedStep.evaluate((element) => element.matches(':focus')))
          break
        await page.keyboard.press('Tab')
      }
      expect(
        await selectedStep.evaluate((element) =>
          element.matches(':focus-visible'),
        ),
      ).toBe(true)
      const selectedStepId = await selectedStep.getAttribute(
        'data-timeline-entry-id',
      )
      if (!selectedStepId) {
        throw new Error('Expected Timeline entry ids')
      }
      const durationPlot = page.locator(
        `[data-timeline-entry-id=${JSON.stringify(selectedStepId)}][data-timeline-plot="duration"]`,
      )
      const durationPlotBox = await durationPlot.boundingBox()
      const durationMark = durationPlot.locator(
        'xpath=following-sibling::span[1]',
      )
      const durationLabel = durationMark.locator(
        '[data-timeline-duration-label]',
      )
      const durationMarkBox = await durationMark.boundingBox()
      const durationLabelBox = await durationLabel.boundingBox()
      const durationMarkStyle = await durationMark.getAttribute('style')
      expect(durationPlotBox).not.toBeNull()
      const resolvedDurationPlotBox = requiredValue(durationPlotBox)
      expect(resolvedDurationPlotBox.width).toBeGreaterThanOrEqual(44)
      expect(resolvedDurationPlotBox.height).toBe(44)
      expect(durationMarkBox).not.toBeNull()
      expect(durationLabelBox).not.toBeNull()
      const resolvedDurationMarkBox = requiredValue(durationMarkBox)
      const resolvedDurationLabelBox = requiredValue(durationLabelBox)
      expect(resolvedDurationLabelBox.x).toBeGreaterThanOrEqual(
        resolvedDurationMarkBox.x,
      )
      expect(
        resolvedDurationLabelBox.x + resolvedDurationLabelBox.width,
      ).toBeLessThanOrEqual(
        resolvedDurationMarkBox.x + resolvedDurationMarkBox.width,
      )
      expect(
        await durationMark.evaluate(
          (element) =>
            element.ownerDocument.defaultView?.getComputedStyle(element)
              .overflowX,
        ),
      ).toBe('hidden')
      await durationPlot.click()
      expect(await selectedStep.getAttribute('aria-pressed')).toBe('true')
      expect(await selectedEntry.textContent()).toContain(
        'Then payment is captured',
      )
      expect(await durationMark.getAttribute('style')).toBe(durationMarkStyle)
      await resolvedAction.focus()
      await page.keyboard.press('Enter')
      expect(await resolvedAction.getAttribute('aria-pressed')).toBe('true')
      expect(await selectedEntry.textContent()).toContain('Click pay on chrome')
      const follow = page.getByRole('switch', { name: 'Follow' })
      expect(await follow.getAttribute('aria-checked')).toBe('false')
      await follow.click()
      expect(await follow.getAttribute('aria-checked')).toBe('true')
      expect(
        await timeline.locator('button[aria-pressed="true"]').count(),
      ).toBe(1)
      const timelineChart = page.getByRole('region', {
        name: 'Execution timeline chart',
      })
      const chartBox = await timelineChart.boundingBox()
      const detailBox = await selectedEntry.boundingBox()
      expect(chartBox).not.toBeNull()
      expect(detailBox).not.toBeNull()
      const timeRulerViewport = page.getByRole('region', {
        name: 'Scrollable execution time ruler',
      })
      const timeRuler = page.getByRole('img', {
        name: 'Execution time ruler',
      })
      const tickLabels = timeRuler.locator('[data-timeline-tick]')
      const finalTickLabel = tickLabels.last()
      const timeRulerBox = await timeRuler.boundingBox()
      const finalTickLabelBox = await finalTickLabel.boundingBox()
      expect(await tickLabels.count()).toBeGreaterThan(1)
      expect(timeRulerBox).not.toBeNull()
      expect(finalTickLabelBox).not.toBeNull()
      const resolvedTimeRulerBox = requiredValue(timeRulerBox)
      const resolvedFinalTickLabelBox = requiredValue(finalTickLabelBox)
      expect(
        resolvedFinalTickLabelBox.x + resolvedFinalTickLabelBox.width,
      ).toBeLessThanOrEqual(resolvedTimeRulerBox.x + resolvedTimeRulerBox.width)
      expect(
        await finalTickLabel.evaluate(
          (element) =>
            element.ownerDocument.defaultView?.getComputedStyle(element)
              .whiteSpace,
        ),
      ).toBe('nowrap')
      const horizontalScrollbar = timelineChart.locator(
        '[data-slot="scroll-area-scrollbar"][data-orientation="horizontal"]',
      )
      const scrollbarBox = await horizontalScrollbar.boundingBox()
      expect(scrollbarBox).not.toBeNull()
      expect(requiredValue(scrollbarBox).height).toBeGreaterThanOrEqual(8)
      await timeRulerViewport.focus()
      await page.keyboard.press('End')
      await page.waitForTimeout(100)
      expect(
        await timeRulerViewport.evaluate((element) => element.scrollLeft),
      ).toBeGreaterThan(0)
      const queueText = await workbenchRail(page).textContent()
      expect(queueText).toContain('chrome')
      expect(queueText).toContain('firefox')
      expect(queueText).toContain('Pay for the order')
      expect(queueText).toContain('Review the purchase')
      expect(queueText).toContain('Complete a purchase')
      await failedResult.click()
      const diagnosisUrl = new URL(page.url())
      expect(diagnosisUrl.pathname).toMatch(/^\/runs\/[^/]+$/)
      expect(Object.fromEntries(diagnosisUrl.searchParams)).toEqual({
        specification: 'features/checkout.feature',
        scenario: 'scnpaybbbbbbbbbb',
        profile: 'chrome',
        attempt: '1',
      })
      expect(await timeline.textContent()).toContain('Then payment is captured')
      expect(await timeline.textContent()).toContain('Payment was declined')
      const whyItFailed = page.getByRole('region', { name: 'Why it failed' })
      await whyItFailed.waitFor()
      expect(
        await page
          .getByRole('tab', { name: 'Timeline' })
          .getAttribute('aria-selected'),
      ).toBe('true')
      const whyText = await whyItFailed.textContent()
      expect(whyText).toContain('Step 1 · Then payment is captured')
      expect(whyText).toContain('Step message')
      expect(whyText).toContain('Payment was declined')
      expect(whyText).toContain('Expected outcome')
      expect(whyText).toContain('features/checkout.feature:6:5')
      expect(whyText).toContain('Attempt 1 of 1 · no retries')
      await whyItFailed
        .getByRole('img', {
          name: 'screenshot from failed result for Pay for the order: Then payment is captured',
        })
        .waitFor()
      expect(
        await whyItFailed
          .getByRole('link', {
            name: 'Open in editor: features/checkout.feature',
          })
          .getAttribute('href'),
      ).toMatch(/^\/specifications\/[^/]+\/edit$/)
      const diagnosisLink = page.url()
      await page.reload()
      await page
        .getByRole('heading', { name: 'Pay for the order · chrome' })
        .waitFor()
      await page.waitForTimeout(100)
      expect(page.url()).toBe(diagnosisLink)
      expect(await timeline.textContent()).toContain('Then payment is captured')
      const artifactsTab = page.getByRole('tab', { name: 'Artifacts' })
      await artifactsTab.click()
      await expect
        .poll(() => artifactsTab.getAttribute('aria-selected'))
        .toBe('true')
      await page
        .getByRole('tabpanel', { name: 'Artifacts', exact: true })
        .getByRole('img', {
          name: 'screenshot from failed result for Pay for the order: Then payment is captured',
        })
        .waitFor()
      const [artifactDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: 'Download screenshot' }).click(),
      ])
      expect(artifactDownload.suggestedFilename()).toBe(
        'scnpaybbbbbbbbbb-chrome-attempt-1-step-1.png',
      )
      expect(await Bun.file(await artifactDownload.path()).bytes()).toEqual(
        await Bun.file(join(project, 'failure.png')).bytes(),
      )
      await page.getByRole('tab', { name: 'Diagnostics' }).click()
      expect(
        await page.getByText('Payment was declined').count(),
      ).toBeGreaterThan(0)
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio discovers mobile targets and runs a deterministic web, Android, and iOS matrix', async () => {
    const project = await createStudioProject('mobile-target-matrix')
    const screenshot = join(project, 'failure.png')
    const sessionMarker = join(project, 'mobile-session-opened')
    await Bun.write(
      join(project, 'pickle.config.jsonc'),
      JSON.stringify({
        schemaVersion: 1,
        specifications: 'features/**/*.feature',
        concurrency: 3,
        artifacts: { capture: 'always' },
        executionTargetProfiles: {
          web: { adapter: 'custom', capabilities: ['screenshots'] },
          android: {
            adapter: 'mobile',
            capabilities: ['android', 'screenshots', 'device-logs'],
            mobile: {
              executionTarget: 'android-emulator',
              application: {
                id: 'com.example.checkout',
                binaryPath: '/apps/checkout.apk',
              },
            },
          },
          ios: {
            adapter: 'mobile',
            capabilities: ['ios', 'screenshots'],
            mobile: {
              executionTarget: 'ios-simulator',
              application: {
                id: 'com.example.checkout',
                binaryPath: '/apps/Checkout.app',
              },
            },
          },
        },
      }),
    )
    await Bun.write(
      join(project, 'pickle.extensions.ts'),
      `
const adapter = (configuredProfile) => ({
  capabilities: ['android', 'ios', 'screenshots'],
  async discoverTargets() {
    return [{
      id: configuredProfile === 'android'
        ? 'emulator-5554'
        : 'simulator-iphone-16',
      name: configuredProfile === 'android'
        ? 'Pixel 9 API 35'
        : 'iPhone 16 Pro',
      state: 'booted',
      capabilities: [configuredProfile, 'screenshots'],
    }]
  },
  async openSession(input) {
    await Bun.write(${JSON.stringify(sessionMarker)}, 'opened')
    return {
      async executeStep(step) {
        const profile = input.executionTargetProfile.id
        return {
          state: 'passed',
          resolvedActions: [{
            description: profile === 'web'
              ? 'Click checkout in the browser'
              : \`Tap checkout on \${profile}\`,
          }],
          artifacts: profile === 'web' ? undefined : [{
            kind: 'screenshot',
            path: ${JSON.stringify(screenshot)},
            mediaType: 'image/png',
          }],
        }
      },
      async close() {},
    }
  },
})

export default {
  adapters: {
    web: adapter('web'),
    android: adapter('android'),
    ios: adapter('ios'),
  },
}
`,
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.route('**/api/mobile-targets', async (route) => {
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify([
            {
              profileId: 'android',
              executionTarget: 'android-emulator',
              targets: [
                {
                  id: 'emulator-5554',
                  name: 'Pixel 9 API 35',
                  state: 'booted',
                  capabilities: ['android', 'screenshots'],
                },
              ],
            },
            {
              profileId: 'ios',
              executionTarget: 'ios-simulator',
              targets: [
                {
                  id: 'simulator-iphone-16',
                  name: 'iPhone 16 Pro',
                  state: 'booted',
                  capabilities: ['ios', 'screenshots'],
                },
              ],
            },
          ]),
        })
      })
      await page.goto(url)
      await runSpecification(page)
      await page
        .getByRole('alert')
        .filter({ hasText: 'lacks configured capabilities: device-logs' })
        .waitFor()
      expect(await Bun.file(sessionMarker).exists()).toBe(false)
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('button', { name: 'android' }).click()
      expect(await page.getByLabel('Mobile application id').inputValue()).toBe(
        'com.example.checkout',
      )
      expect(
        await page.getByLabel('Mobile application binary path').inputValue(),
      ).toBe('/apps/checkout.apk')
      await page.getByLabel('Profile capabilities').fill('android, screenshots')
      await page
        .getByRole('button', { name: 'Discover mobile targets' })
        .click()
      await page
        .getByRole('button', { name: 'Pixel 9 API 35 · booted' })
        .click()
      expect(await page.getByLabel('Mobile target id').inputValue()).toBe(
        'emulator-5554',
      )
      await page.getByRole('button', { name: 'Android Emulator' }).click()
      expect(await page.getByLabel('Mobile target id').inputValue()).toBe(
        'emulator-5554',
      )
      await page.getByRole('button', { name: 'iOS Simulator' }).click()
      expect(await page.getByLabel('Mobile target id').inputValue()).toBe('')
      await page.getByRole('button', { name: 'Android Emulator' }).click()
      await page.getByLabel('Mobile target id').fill('emulator-5554')
      await page.getByLabel('Mobile target id').fill('')
      await saveExecutionTargetProfile(page, 'android')
      expect(
        await Bun.file(join(project, 'pickle.config.jsonc')).text(),
      ).not.toContain('targetId')
      await page
        .getByRole('button', { name: 'Discover mobile targets' })
        .click()
      await page
        .getByRole('button', { name: 'Pixel 9 API 35 · booted' })
        .click()
      await saveExecutionTargetProfile(page, 'android')
      const savedConfig = await Bun.file(
        join(project, 'pickle.config.jsonc'),
      ).text()
      expect(savedConfig).toContain('emulator-5554')
      expect(savedConfig).not.toContain('secret')

      await page.getByRole('button', { name: 'Specifications' }).click()
      await runSpecification(page)
      for (const profile of ['web', 'android', 'ios']) {
        await scenarioResult(
          page,
          `Pay for the order ${profile} passed`,
        ).waitFor({ timeout: 20_000 })
      }
      await scenarioResult(page, 'Pay for the order android passed').click()
      await page.getByRole('tab', { name: 'Timeline' }).click()
      const timeline = page.getByRole('list', {
        name: 'Execution timeline',
      })
      expect(await timeline.textContent()).toContain('Then payment is captured')
      await page.getByRole('tab', { name: 'Artifacts' }).click()
      expect(await page.getByRole('img', { name: /screenshot/ }).count()).toBe(
        1,
      )
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio manages immutable history and portable runs', async () => {
    const project = await createStudioProject('run-history')
    await Bun.write(
      join(project, 'features', 'search.feature'),
      `@pickle:id:specsearchaaaaaaa @pickle:state:active
Feature: Search
  @pickle:id:scnquerybbbbbbbb
  Scenario: Query the catalog
    Then results are shown`,
    )
    const configPath = join(project, 'pickle.config.jsonc')
    const config = await Bun.file(configPath).json()
    await Bun.write(
      configPath,
      JSON.stringify({
        ...config,
        applicationRevision: 'app-42',
        retention: { days: 14, maxBytes: 1 },
      }),
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    try {
      await page.goto(url)
      await runSpecification(page)
      await waitForScenarioResult(page, 'Pay for the order chrome failed')
      const indexedHistory = historyIndexSchema.parse(
        await page.evaluate(async () => {
          const response = await fetch('/api/runs')
          return response.json()
        }),
      )
      expect(indexedHistory.runs[0]?.specificationUris).toEqual([
        'features/checkout.feature',
      ])
      await page.getByRole('button', { name: 'Runs', exact: true }).click()

      const history = page.getByRole('table', { name: 'Test run history' })
      await history.waitFor()
      await expect.poll(() => history.getByRole('row').count()).toBe(2)
      const run = history.getByRole('row').nth(1)
      expect(await run.textContent()).toContain('Ad hoc selection')
      expect(await run.textContent()).toContain('chrome, firefox')
      expect(await run.textContent()).toContain('failed')
      expect(await run.textContent()).toContain('6 results')

      await page
        .getByRole('button', { name: 'Specifications', exact: true })
        .click()
      const specificationRail = workbenchRail(page)
      await specificationRail
        .getByRole('tab', { name: 'Specifications' })
        .click()
      await specificationRail
        .getByRole('button', { name: /^Search\s+\d+$/ })
        .click()
      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      await page.getByRole('button', { name: 'Specification: All' }).click()
      await page.getByRole('menuitemradio', { name: 'Search' }).click()
      await page.getByText('No Test runs match these filters.').waitFor()
      expect(
        await page.getByRole('table', { name: 'Test run history' }).count(),
      ).toBe(0)
      expect(new URL(page.url()).pathname).toBe('/runs')
      expect(new URL(page.url()).searchParams.get('specification')).toBe(
        'features/search.feature',
      )
      await page
        .getByRole('button', { name: 'Specifications', exact: true })
        .click()
      await specificationRail
        .getByRole('tab', { name: 'Specifications' })
        .click()
      await specificationRail
        .getByRole('button', { name: /^Checkout\s+\d+$/ })
        .click()
      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      await page.getByRole('button', { name: 'Specification: All' }).click()
      await page.getByRole('menuitemradio', { name: 'Checkout' }).click()
      await history.waitFor()

      await run.getByRole('button', { name: /^Actions for run / }).click()
      await page.getByRole('menuitem', { name: 'Rerun failures' }).click()
      await history.getByRole('row').nth(2).waitFor({ timeout: 20_000 })
      expect(await history.getByRole('row').count()).toBe(3)
      expect(await history.getByRole('row').nth(1).textContent()).toContain(
        'Rerun of',
      )

      for (const rowIndex of [1, 2]) {
        await history
          .getByRole('row')
          .nth(rowIndex)
          .getByRole('button', { name: /^Actions for run / })
          .click()
        await page
          .getByRole('menuitemcheckbox', { name: 'Select for comparison' })
          .click()
        await page.keyboard.press('Escape')
      }
      await page.getByText('2 of 2 runs selected for comparison').waitFor()
      await page.getByRole('button', { name: 'Run history actions' }).click()
      await page
        .getByRole('menuitem', { name: 'Compare selected runs' })
        .click()
      const comparison = page.getByRole('table', { name: 'Run comparison' })
      expect(await comparison.textContent()).toContain('Pay for the order')
      expect(await comparison.textContent()).toContain('chrome')

      expect(
        await history.getByRole('button', { name: 'Review run' }).count(),
      ).toBe(0)
      await openAttemptFromRunRow(history.getByRole('row').nth(2))
      await page
        .getByRole('heading', {
          name: 'Pay for the order · chrome',
        })
        .waitFor()
      expect(
        await page
          .getByRole('tab', { name: 'Timeline' })
          .getAttribute('aria-selected'),
      ).toBe('true')
      expect(new URL(page.url()).pathname).toMatch(/^\/runs\/[^/]+$/)
      const resultsTable = page.getByRole('table', { name: 'Test results' })
      await resultsTable.waitFor()
      const resultRows = resultsTable.getByRole('row')
      expect(await resultRows.nth(1).textContent()).toContain(
        'Pay for the order',
      )
      expect(await resultRows.nth(1).textContent()).toContain('failed')
      expect(await resultRows.last().textContent()).not.toContain('failed')
      await page.getByText('app-42').waitFor()
      await page
        .getByRole('button', { name: 'Execution details', exact: true })
        .first()
        .click()
      expect(await page.getByText('adaptive').count()).toBeGreaterThan(0)
      expect(await page.getByText('uncacheable').count()).toBeGreaterThan(0)
      expect(await page.getByText('0 inferences').count()).toBeGreaterThan(0)
      expect(
        await page
          .getByRole('button', { name: 'Rerun selected result' })
          .count(),
      ).toBeGreaterThan(0)
      await page
        .getByRole('heading', {
          name: 'Pay for the order · chrome',
        })
        .waitFor()
      expect(new URL(page.url()).pathname).toMatch(/^\/runs\/[^/]+$/)
      expect(
        await page
          .getByRole('tab', { name: 'Timeline' })
          .getAttribute('aria-selected'),
      ).toBe('true')
      const evidenceTimeline = page.getByRole('list', {
        name: 'Execution timeline',
      })
      const evidenceTimelineFilters = page.getByRole('list', {
        name: 'Filter timeline by entry type',
      })
      expect(await evidenceTimeline.textContent()).toContain('Step')
      expect(await evidenceTimeline.textContent()).not.toContain('Run event')
      expect(await evidenceTimeline.textContent()).not.toContain(
        'Diagnostic entry',
      )
      expect(await evidenceTimeline.textContent()).not.toContain(
        'Test artifact',
      )
      await evidenceTimelineFilters
        .getByRole('button', { name: 'Test artifact' })
        .click()
      expect(await evidenceTimeline.textContent()).toContain('Test artifact')
      await evidenceTimelineFilters
        .getByRole('button', { name: 'Diagnostic entry' })
        .click()
      expect(await evidenceTimeline.textContent()).toContain('Diagnostic entry')
      expect(await evidenceTimeline.textContent()).toContain('Failure context')
      await evidenceTimelineFilters
        .getByRole('button', { name: 'Run event' })
        .click()
      expect(await evidenceTimeline.textContent()).toContain('Run event')
      await page.getByRole('tab', { name: 'Artifacts' }).click()
      const screenshots = page.getByRole('img', {
        name: 'screenshot from failed result for Pay for the order: Then payment is captured',
      })
      expect(await screenshots.count()).toBeGreaterThan(0)
      expect(
        await page.getByRole('link', { name: 'Download screenshot' }).count(),
      ).toBe(1)
      await page
        .getByRole('button', { name: 'File details', exact: true })
        .click()
      await page.getByText('image/png', { exact: true }).waitFor()
      const deepLink = page.url()
      await page.route('**/api/runs/*', async (route) => {
        if (route.request().method() === 'GET') await Bun.sleep(500)
        await route.continue()
      })
      await page.reload()
      await page.getByRole('status', { name: 'Opening Test run' }).waitFor()
      await page
        .getByRole('heading', {
          name: 'Pay for the order · chrome',
        })
        .waitFor()
      await page.unroute('**/api/runs/*')
      expect(page.url()).toBe(deepLink)
      await resultsTable
        .getByRole('button', {
          name: /^Complete a purchase · chrome · Attempt 1 · passed/,
        })
        .first()
        .click()
      expect(
        await page
          .getByRole('tab', { name: 'Overview' })
          .getAttribute('aria-selected'),
      ).toBe('true')
      expect(new URL(page.url()).pathname).toMatch(/^\/runs\/[^/]+$/)
      await resultsTable
        .getByRole('button', {
          name: /^Pay for the order · chrome · Attempt 1 · failed/,
        })
        .click()
      const originalRunId = requiredValue(indexedHistory.runs[0]).id
      expect(new URL(page.url()).pathname).toBe(
        `/runs/${encodeURIComponent(originalRunId)}`,
      )
      await page.getByRole('button', { name: 'Rerun selected result' }).click()
      await expect
        .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
        .not.toBe(`/runs/${encodeURIComponent(originalRunId)}`)
      expect(new URL(page.url()).pathname).toMatch(/^\/runs\/[^/]+$/)
      await page
        .getByText(`Rerun of ${originalRunId}`, { exact: true })
        .waitFor({ timeout: 20_000 })
      await page.getByRole('button', { name: 'Back to Runs' }).click()
      await history.getByRole('row').nth(3).waitFor({ timeout: 20_000 })
      const focusedRerun = history.getByRole('row').nth(1)
      await focusedRerun.getByText('1 result').waitFor({ timeout: 20_000 })
      expect(await focusedRerun.textContent()).toContain('chrome')
      const focusedRunLabel = await focusedRerun
        .getByRole('button', { name: /^Open run / })
        .getAttribute('aria-label')
      expect(focusedRunLabel).toMatch(/^Open run .+/)
      expect(focusedRunLabel).not.toBe(`Open run ${originalRunId}`)
      expect(await focusedRerun.textContent()).toContain(
        `Rerun of ${originalRunId}`,
      )
      expect(await page.getByText('14 days · 1 B').count()).toBe(1)
      await openRunDetailsFromRow(page, focusedRerun)
      await page
        .getByRole('heading', { name: 'Pay for the order · chrome' })
        .waitFor()
      expect(await page.getByText('app-42').count()).toBeGreaterThan(0)
      expect(
        await page
          .getByRole('table', { name: 'Test results' })
          .getByRole('row')
          .count(),
      ).toBe(2)

      await page.getByRole('button', { name: 'Back to Runs' }).click()
      await openRunDetailsFromRow(
        page,
        history.getByRole('row').filter({ hasText: '6 results' }).first(),
      )
      await page.getByRole('tab', { name: 'Artifacts' }).click()
      expect(
        await page.getByRole('link', { name: 'Download screenshot' }).count(),
      ).toBe(1)
      const exportButton = page.getByRole('button', {
        name: 'Download report',
      })
      await exportButton.focus()
      await page.keyboard.press('ArrowDown')
      expect(pageErrors).toEqual([])
      const exportMenu = page.locator('[data-slot="dropdown-menu-content"]')
      await exportMenu.waitFor()
      expect(await exportMenu.getAttribute('role')).toBe('menu')
      const reportHrefs = Object.fromEntries(
        await Promise.all(
          [
            'JSON report',
            'NDJSON events',
            'JUnit report',
            'HTML report',
            'Run archive',
            'Allure results',
          ].map(async (label) => [
            label,
            await exportMenu
              .getByRole('menuitem', { name: label })
              .getAttribute('href'),
          ]),
        ),
      )
      await expect
        .poll(() =>
          exportMenu
            .getByRole('menuitem', { name: 'JSON report' })
            .evaluate((element) => element.matches(':focus')),
        )
        .toBe(true)
      await page.keyboard.press('ArrowDown')
      await expect
        .poll(() =>
          exportMenu
            .getByRole('menuitem', { name: 'NDJSON events' })
            .evaluate((element) => element.matches(':focus')),
        )
        .toBe(true)
      const runId = decodeURIComponent(
        requiredValue(reportHrefs['JSON report']).split('/').at(-2),
      )
      const textReports = await page.evaluate(
        async (hrefs) => {
          const reports: Record<string, TextReportResponse> = {}
          for (const [label, href] of Object.entries(hrefs)) {
            if (!href) throw new Error(`Missing ${label} export URL`)
            const response = await fetch(href)
            reports[label] = {
              body: await response.text(),
              contentDisposition: response.headers.get('content-disposition'),
              contentType: response.headers.get('content-type'),
            }
          }
          return reports
        },
        {
          json: reportHrefs['JSON report'],
          ndjson: reportHrefs['NDJSON events'],
          junit: reportHrefs['JUnit report'],
          html: reportHrefs['HTML report'],
          archive: reportHrefs['Run archive'],
        },
      )
      const jsonReport = requiredValue(textReports.json)
      const ndjsonReport = requiredValue(textReports.ndjson)
      const junitReport = requiredValue(textReports.junit)
      const htmlReport = requiredValue(textReports.html)
      const archiveReport = requiredValue(textReports.archive)
      expect(JSON.parse(jsonReport.body).id).toBe(runId)
      expect(
        ndjsonReport.body
          .trim()
          .split('\n')
          .every(
            (line) =>
              z.object({ type: z.string() }).safeParse(JSON.parse(line))
                .success,
          ),
      ).toBe(true)
      expect(junitReport.body).toContain('<testsuites')
      expect(htmlReport.body).toContain('<!DOCTYPE html>')
      expect(htmlReport.body.match(/data:image\/png;base64,/g)?.length).toBe(1)
      expect(JSON.parse(archiveReport.body).manifest.id).toBe(runId)
      expect(jsonReport).toMatchObject({
        contentType: 'application/json; charset=utf-8',
        contentDisposition: `attachment; filename="${runId}.json"`,
      })
      expect(ndjsonReport).toMatchObject({
        contentType: 'application/x-ndjson; charset=utf-8',
        contentDisposition: `attachment; filename="${runId}.ndjson"`,
      })
      expect(junitReport).toMatchObject({
        contentType: 'application/xml; charset=utf-8',
        contentDisposition: `attachment; filename="${runId}.xml"`,
      })
      expect(htmlReport).toMatchObject({
        contentType: 'text/html; charset=utf-8',
        contentDisposition: `attachment; filename="${runId}.html"`,
      })
      expect(archiveReport).toMatchObject({
        contentType: 'application/json; charset=utf-8',
        contentDisposition: `attachment; filename="${runId}.pickle-run.json"`,
      })
      const allureResponse = await page.evaluate(async (href) => {
        if (!href) throw new Error('Missing Allure export URL')
        const response = await fetch(href)
        return {
          contentDisposition: response.headers.get('content-disposition'),
          contentType: response.headers.get('content-type'),
          signature: [
            ...new Uint8Array(await response.arrayBuffer()).slice(0, 4),
          ],
        }
      }, reportHrefs['Allure results'])
      expect(allureResponse).toEqual({
        contentDisposition: `attachment; filename="${runId}-allure-results.zip"`,
        contentType: 'application/zip',
        signature: [0x50, 0x4b, 0x03, 0x04],
      })
      await page
        .getByRole('menuitemcheckbox', {
          name: 'Include all artifacts in HTML report',
        })
        .click()
      const allArtifactsHtmlHref = await page
        .getByRole('menuitem', { name: 'HTML report' })
        .getAttribute('href')
      expect(allArtifactsHtmlHref).toContain('artifacts=all')
      const allArtifactsHtml = await page.evaluate(async (href) => {
        if (!href) throw new Error('Missing HTML export URL')
        return (await fetch(href)).text()
      }, allArtifactsHtmlHref)
      expect(allArtifactsHtml.match(/data:image\/png;base64,/g)?.length).toBe(2)
      await page.keyboard.press('Escape')

      await exportButton.click()
      expect(
        await page
          .getByRole('menuitemcheckbox', {
            name: 'Include all artifacts in HTML report',
          })
          .getAttribute('aria-checked'),
      ).toBe('true')
      await page.keyboard.press('Escape')

      const archivePath = join(project, 'importable-run.json')
      const archive = JSON.parse(archiveReport.body)
      archive.manifest.id = 'run-imported'
      for (const event of archive.events) {
        if (event.type === 'run-started') event.run.id = 'run-imported'
      }
      const importBytes = `${JSON.stringify(archive, null, 2)}\n`
      await Bun.write(archivePath, importBytes)
      await page.getByRole('button', { name: 'Back to Runs' }).click()
      await page.getByLabel('Import run archive').setInputFiles(archivePath)
      await history.getByText('run-imported').waitFor({ timeout: 20_000 })
      await page
        .getByRole('dialog')
        .filter({ hasText: 'Test run imported' })
        .filter({ hasText: 'run-imported is now available in Runs.' })
        .waitFor()
      expect(
        await Bun.file(
          join(
            resolveLocalProjectStorage(project).archivesDirectory,
            'run-imported.json',
          ),
        ).text(),
      ).toBe(importBytes)

      const runActions = history
        .getByRole('button', { name: /^Actions for run / })
        .first()
      await runActions.focus()
      await page.keyboard.press('Enter')
      const pin = page.getByRole('menuitem', { name: /^Pin/ })
      await pin
        .getByText('Protect this Test run from retention deletion.')
        .waitFor()
      await pin.focus()
      await page.keyboard.press('Enter')
      await history.getByText('Pinned', { exact: true }).waitFor()
      const pinnedToast = page
        .getByRole('dialog')
        .filter({ hasText: 'Test run pinned' })
        .filter({ hasText: 'protected from retention deletion.' })
      await pinnedToast.waitFor()
      await pinnedToast.waitFor({ state: 'detached' })

      await page.getByRole('button', { name: 'Delete eligible runs' }).click()
      await page.getByText(/Deleted \d+ local Test runs/).waitFor()
      expect(
        await Bun.file(
          join(
            resolveLocalProjectStorage(project).archivesDirectory,
            'run-imported.json',
          ),
        ).text(),
      ).toBe(importBytes)
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio imports a diagnosable failure without the source project', async () => {
    const source = await createStudioProject('portable-diagnosis-source')
    const archivePath = join(fixture.workspace, 'portable-diagnosis.json')
    const sourceStudio = await startStudio(source)
    const sourcePage = await browser.newPage()
    let sourceRunId = ''
    try {
      await sourcePage.goto(sourceStudio.url)
      await runSpecification(sourcePage)
      await waitForScenarioResult(sourcePage, 'Pay for the order chrome failed')
      await expectRunningStatusCleared(sourcePage)
      const sourceHistory = historyIndexSchema.parse(
        await sourcePage.evaluate(async () =>
          (await fetch('/api/runs')).json(),
        ),
      )
      sourceRunId = requiredValue(sourceHistory.runs[0]).id
      const exports = await sourcePage.evaluate(async (runId) => {
        const [archiveResponse, htmlResponse] = await Promise.all([
          fetch(`/api/history/${encodeURIComponent(runId)}/archive`),
          fetch(`/api/history/${encodeURIComponent(runId)}/html`),
        ])
        if (!archiveResponse.ok || !htmlResponse.ok) {
          throw new Error('Portable failure export failed')
        }
        return {
          archive: await archiveResponse.text(),
          html: await htmlResponse.text(),
        }
      }, sourceRunId)
      expect(exports.html).toContain('<!DOCTYPE html>')
      expect(exports.html).toContain('Pay for the order')
      expect(exports.html).toContain('data:image/png;base64,')
      await Bun.write(archivePath, exports.archive)
    } finally {
      await sourcePage.close()
      sourceStudio.child.kill()
      await sourceStudio.child.exited
      await rm(source, { recursive: true, force: true })
    }

    const target = await createStudioProject('portable-diagnosis-target')
    await Bun.write(
      join(target, 'features', 'checkout.feature'),
      `@pickle:id:spectargetaaaaaaaa @pickle:state:active
Feature: Unrelated target project
  @pickle:id:scntargetbbbbbbbb
  Scenario: Search the catalog
    Then results are shown
`,
    )
    const targetStudio = await startStudio(target)
    const targetPage = await browser.newPage()
    try {
      await targetPage.goto(targetStudio.url)
      await targetPage
        .getByRole('button', { name: 'Runs', exact: true })
        .click()
      await targetPage
        .getByLabel('Import run archive')
        .setInputFiles(archivePath)
      await targetPage
        .getByRole('dialog')
        .filter({ hasText: 'Test run imported' })
        .filter({ hasText: `${sourceRunId} is now available in Runs.` })
        .waitFor()

      const history = targetPage.getByRole('table', {
        name: 'Test run history',
      })
      const importedRun = history.getByRole('row').filter({
        has: targetPage.getByRole('button', {
          name: `Open run ${sourceRunId}`,
        }),
      })
      expect(await importedRun.textContent()).toContain('failed')
      expect(await importedRun.textContent()).toContain('6 results')
      await openRunDetailsFromRow(targetPage, importedRun)
      await targetPage
        .getByRole('heading', { name: 'Pay for the order · chrome' })
        .waitFor()

      const timeline = targetPage.getByRole('list', {
        name: 'Execution timeline',
      })
      expect(await timeline.textContent()).toContain('Then payment is captured')
      await targetPage
        .getByRole('region', { name: 'Why it failed' })
        .getByText('Payment was declined')
        .waitFor()
      await targetPage.getByRole('tab', { name: 'Diagnostics' }).click()
      await targetPage
        .getByRole('tabpanel', { name: 'Diagnostics' })
        .getByText('Payment was declined')
        .first()
        .waitFor()
      await targetPage.getByRole('tab', { name: 'Artifacts' }).click()
      await targetPage
        .getByRole('tabpanel', { name: 'Artifacts' })
        .getByRole('img', {
          name: 'screenshot from failed result for Pay for the order: Then payment is captured',
        })
        .waitFor()
      const availability = targetPage.getByRole('region', {
        name: 'Artifact availability',
      })
      expect(await availability.textContent()).toContain('recording')
      expect(await availability.textContent()).toContain('not-supported')
      expect(await availability.textContent()).toContain(
        'Choose an execution target that supports this evidence, then run the Scenario again.',
      )
    } finally {
      await targetPage.close()
      targetStudio.child.kill()
      await targetStudio.child.exited
    }
  }, 60_000)

  test('Studio reruns one durable Scenario when names repeat', async () => {
    const project = await createStudioProject('scenario-rerun-identity')
    await Bun.write(
      join(project, 'features', 'checkout.feature'),
      `@pickle:id:speccheckaaaaaaaa @pickle:state:active
Feature: Checkout
  @pickle:id:scnfirstbbbbbbbbb
  Scenario: Complete a purchase
    Then the first purchase succeeds
  @pickle:id:scnsecondcccccccc
  Scenario: Complete a purchase
    Then the second purchase succeeds
`,
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await runSpecification(page)
      await waitForScenarioResult(page, 'Complete a purchase chrome passed')
      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      const history = page.getByRole('table', { name: 'Test run history' })
      await openRunDetailsFromRow(page, history.getByRole('row').nth(1))
      const resultsTable = page.getByRole('table', { name: 'Test results' })
      await resultsTable.waitFor()
      expect(await resultsTable.getByRole('row').count()).toBe(5)
      const sourcePath = new URL(page.url()).pathname

      await page.getByRole('button', { name: 'Rerun selected result' }).click()
      await expect
        .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
        .not.toBe(sourcePath)
      await page.getByText(/^Rerun of /).waitFor({ timeout: 20_000 })
      await page.getByRole('button', { name: 'Back to Runs' }).click()
      await history.getByRole('row').nth(2).waitFor({ timeout: 20_000 })
      await history.getByText('1 result').waitFor({ timeout: 20_000 })
      expect(await history.getByRole('row').nth(1).textContent()).toContain(
        'Rerun of',
      )
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio cancels a live test run without starting another', async () => {
    const project = await createStudioProject('cancel-run')
    const marker = join(project, 'step-started.txt')
    const gate = join(project, 'continue.txt')
    const { child, url } = await startStudio(project, {
      PICKLE_STUDIO_STEP_MARKER: marker,
      PICKLE_STUDIO_CONTINUE: gate,
    })
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await runSpecification(page)
      await page.getByRole('button', { name: 'Cancel run' }).waitFor()
      await expectBusyRunControl(page, 'Run Specification')
      await waitForFile(marker)
      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      const activeRuns = page.getByRole('heading', { name: 'Active Runs' })
      await activeRuns.waitFor()
      const activeRunId = historyIndexSchema.parse(
        await page.evaluate(async () => {
          const response = await fetch('/api/runs')
          return response.json()
        }),
      ).activeRunIds[0]
      expect(activeRunId).toBeDefined()
      if (!activeRunId) throw new Error('Expected an active Test run')
      expect(
        await page
          .getByRole('table', { name: 'Test run history' })
          .textContent(),
      ).not.toContain(activeRunId)
      await page.getByRole('button', { name: 'State: All' }).click()
      await page
        .getByRole('menuitemradio', { name: 'running', exact: true })
        .click()
      expect(new URL(page.url()).searchParams.get('state')).toBe('running')
      await page.reload()
      await activeRuns.waitFor()
      await page.keyboard.press('Meta+k')
      const palette = page.getByRole('dialog', { name: 'Studio commands' })
      await page.locator('[data-slot="command-input"]').fill(activeRunId)
      await palette
        .getByRole('option')
        .filter({ hasText: `Cancel Test run ${activeRunId}` })
        .click()
      await activeRuns.waitFor({ state: 'detached', timeout: 20_000 })
      await page
        .getByRole('button', { name: 'Specifications', exact: true })
        .click()
      await showWorkbenchDetails(page)
      await page.getByRole('button', { name: 'Run Specification' }).waitFor({
        timeout: 20_000,
      })
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio shutdown finalizes an active run before restart', async () => {
    const project = await createStudioProject('restart-active-run')
    const marker = join(project, 'step-started.txt')
    const gate = join(project, 'continue.txt')
    const first = await startStudio(project, {
      PICKLE_STUDIO_STEP_MARKER: marker,
      PICKLE_STUDIO_CONTINUE: gate,
    })
    const page = await browser.newPage()
    let restarted: Awaited<ReturnType<typeof startStudio>> | undefined
    try {
      await page.goto(first.url)
      await runSpecification(page)
      await waitForFile(marker)
      const runningIndex = historyIndexSchema.parse(
        await page.evaluate(async () => {
          const response = await fetch('/api/runs')
          return response.json()
        }),
      )
      const runId = requiredValue(runningIndex.activeRunIds[0])

      first.child.kill('SIGTERM')
      expect(await first.child.exited).toBe(0)

      restarted = await startStudio(project)
      await page.goto(restarted.url)
      const recoveredIndex = historyIndexSchema.parse(
        await page.evaluate(async () => {
          const response = await fetch('/api/runs')
          return response.json()
        }),
      )
      expect(recoveredIndex.activeRunIds).toEqual([])
      expect(recoveredIndex.runs).toContainEqual(
        expect.objectContaining({
          id: runId,
          finishedAt: expect.any(String),
          state: 'cancelled',
        }),
      )

      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      const row = page
        .getByRole('table', { name: 'Test run history' })
        .getByRole('row')
        .filter({ hasText: runId })
      await row.waitFor()
      expect(await row.textContent()).toContain('cancelled')
      await openRunDetailsFromRow(page, row)
      await page.getByRole('table', { name: 'Test results' }).waitFor()
      expect(new URL(page.url()).pathname).toBe(`/runs/${runId}`)
    } finally {
      await page.close()
      if (first.child.exitCode === null) {
        first.child.kill()
        await first.child.exited
      }
      if (restarted) {
        restarted.child.kill()
        await restarted.child.exited
      }
    }
  }, 60_000)

  test('Studio restart marks an abruptly abandoned run as an infrastructure error', async () => {
    const project = await createStudioProject('restart-abandoned-run')
    const marker = join(project, 'step-started.txt')
    const gate = join(project, 'continue.txt')
    await Bun.write(
      join(project, 'features', 'checkout.feature'),
      `@pickle:id:specrecoveraaaaaa @pickle:state:active
Feature: Restart recovery
  @pickle:id:scncompletedaaaaa
  Scenario: Complete before interruption
    Then the first result succeeds
  @pickle:id:scninterruptedaaa
  Scenario: Wait during interruption
    Then the second result waits
`,
    )
    const first = await startStudio(project, {
      PICKLE_STUDIO_STEP_MARKER: marker,
      PICKLE_STUDIO_CONTINUE: gate,
      PICKLE_STUDIO_GATE_SCENARIO: 'Wait during interruption',
    })
    const page = await browser.newPage()
    let restarted: Awaited<ReturnType<typeof startStudio>> | undefined
    try {
      await page.goto(first.url)
      await runSpecification(page)
      await waitForFile(marker)
      const runningIndex = historyIndexSchema.parse(
        await page.evaluate(async () => {
          const response = await fetch('/api/runs')
          return response.json()
        }),
      )
      const runId = requiredValue(runningIndex.activeRunIds[0])
      const storage = resolveLocalProjectStorage(project)
      await waitForFileText(
        join(storage.runsDirectory, runId, 'events.ndjson'),
        '"type":"scenario-finished"',
      )

      first.child.kill('SIGKILL')
      await first.child.exited

      restarted = await startStudio(project)
      await page.goto(restarted.url)
      const recoveredIndex = historyIndexSchema.parse(
        await page.evaluate(async () => {
          const response = await fetch('/api/runs')
          return response.json()
        }),
      )
      expect(recoveredIndex.activeRunIds).toEqual([])
      expect(recoveredIndex.runs).toContainEqual(
        expect.objectContaining({
          id: runId,
          finishedAt: expect.any(String),
          state: 'infrastructure-error',
        }),
      )
      const manifest = testRunManifestSchema.parse(
        await Bun.file(
          join(storage.runsDirectory, runId, 'manifest.json'),
        ).json(),
      )
      expect(manifest.state).toBe('infrastructure-error')
      expect(manifest.results).toContainEqual(
        expect.objectContaining({
          scenario: expect.objectContaining({
            name: 'Complete before interruption',
          }),
          state: 'passed',
        }),
      )
      expect(
        manifest.results.some(
          (result) => result.scenario.name === 'Wait during interruption',
        ),
      ).toBe(false)
      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      const row = page
        .getByRole('table', { name: 'Test run history' })
        .getByRole('row')
        .filter({ hasText: runId })
      await row.waitFor()
      expect(await row.textContent()).toContain('infrastructure-error')
    } finally {
      await page.close()
      if (first.child.exitCode === null) {
        first.child.kill('SIGKILL')
        await first.child.exited
      }
      if (restarted) {
        restarted.child.kill()
        await restarted.child.exited
      }
    }
  }, 60_000)

  test('Studio runs a single Scenario without the rest of the Specification', async () => {
    const project = await createStudioProject('single-scenario')
    const marker = join(project, 'step-started.txt')
    const gate = join(project, 'continue.txt')
    const { child, url } = await startStudio(project, {
      PICKLE_STUDIO_STEP_MARKER: marker,
      PICKLE_STUDIO_CONTINUE: gate,
    })
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page
        .getByRole('button', { name: 'Run Scenario Pay for the order' })
        .click()
      const running = runningResults(page)
      await running.waitFor()
      await scenarioResult(page, 'Pay for the order chrome running').waitFor()
      await Bun.write(gate, 'continue')
      await waitForScenarioResult(page, 'Pay for the order chrome failed')
      await expectRunningStatusCleared(page)
      const queue = workbenchRail(page)
      expect(await queue.textContent()).toContain('Pay for the order')
      expect(await queue.textContent()).not.toContain('Review the purchase')
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio keeps the workbench focused until Edit opens Gherkin with autocomplete', async () => {
    const project = await createStudioProject('author-specification')
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await workbenchRail(page).waitFor()
      expect(
        await page
          .getByRole('region', { name: 'Specification outline' })
          .count(),
      ).toBe(0)
      expect(await page.getByLabel('Active model').count()).toBe(0)
      expect(
        await page.getByRole('button', { name: 'Show structure' }).count(),
      ).toBe(0)
      expect(
        await page
          .getByRole('region', { name: 'Specification metadata' })
          .count(),
      ).toBe(0)
      expect(await page.locator('.monaco-editor').count()).toBe(0)
      expect(
        await page.getByRole('button', { name: 'Run Specification' }).count(),
      ).toBe(1)
      await showWorkbenchDetails(page)
      const runBox = await page
        .getByRole('button', { name: 'Run Specification' })
        .boundingBox()
      const editBox = await page
        .getByRole('button', { name: 'Edit Specification' })
        .boundingBox()
      expect(runBox).not.toBeNull()
      expect(editBox).not.toBeNull()
      const desktopViewport = page.viewportSize() ?? {
        width: 1280,
        height: 720,
      }
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByRole('button', { name: 'Show Right sidebar' }).click()
      const mobileRunBox = await page
        .getByRole('button', { name: 'Run Specification' })
        .boundingBox()
      const mobileEditBox = await page
        .getByRole('button', { name: 'Edit Specification' })
        .boundingBox()
      expect(mobileRunBox).not.toBeNull()
      expect(mobileEditBox).not.toBeNull()
      expect(requiredValue(mobileEditBox).y).toBeGreaterThanOrEqual(
        requiredValue(mobileRunBox).y,
      )
      expect(
        await page.evaluate(() => {
          const viewportHost = globalThis
          return (
            viewportHost.document.documentElement.scrollWidth <=
            viewportHost.innerWidth
          )
        }),
      ).toBe(true)
      await page.setViewportSize(desktopViewport)
      await page.getByRole('button', { name: 'Show Right sidebar' }).waitFor()
      await editSpecification(page)
      expect(
        await page.getByRole('navigation', { name: 'Specifications' }).count(),
      ).toBe(0)
      expect(await page.getByRole('button', { name: 'History' }).count()).toBe(
        0,
      )
      await page
        .getByRole('region', { name: 'Specification metadata' })
        .waitFor()
      await page.locator('.monaco-editor').waitFor()
      const current = await gherkinValue(page)
      expect(current).toContain('# keep this comment')
      expect(current).toContain('Feature: Checkout')
      await page.evaluate(() => {
        const editor = globalThis.monaco?.editor.getEditors()[0]
        const model = editor?.getModel()
        if (!editor || !model) return
        editor.setValue(`${editor.getValue()}\n    Gi`)
        const lineNumber = model.getLineCount()
        editor.setPosition({
          lineNumber,
          column: model.getLineMaxColumn(lineNumber),
        })
        editor.focus()
        editor.trigger('test', 'editor.action.triggerSuggest', {})
      })
      await page
        .locator('.suggest-widget.visible')
        .filter({ hasText: 'Given' })
        .waitFor()
      await setGherkinValue(
        page,
        current
          .replace('Feature: Checkout', 'Feature: Basket')
          .replace(
            'Then payment is captured',
            'Then payment is captured\n    And a receipt is shown',
          ),
      )
      await page.getByRole('button', { name: 'Save Specification' }).click()
      let written = ''
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        written = await Bun.file(
          join(project, 'features', 'checkout.feature'),
        ).text()
        if (written.includes('Feature: Basket')) break
        await Bun.sleep(50)
      }
      expect(written).toContain('# keep this comment')
      expect(written).toContain('Feature: Basket')
      expect(written).toContain('And a receipt is shown')
      await page.getByRole('button', { name: 'View Specification' }).click()
      const catalog = workbenchRail(page)
      await catalog.waitFor()
      await catalog.getByRole('tab', { name: 'Specifications' }).click()
      await catalog.getByRole('button', { name: /^Basket\s+\d+$/ }).waitFor()
      expect(
        await page
          .getByRole('region', { name: 'Specification outline' })
          .count(),
      ).toBe(0)
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio reloads clean Specification buffers and reviews conflicts for edited buffers', async () => {
    const project = await createStudioProject('author-conflicts')
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await showWorkbenchDetails(page)
      await page.getByRole('button', { name: 'Edit Specification' }).waitFor()
      await Bun.write(
        join(project, 'features', 'checkout.feature'),
        `# keep this comment
@pickle:id:speccheckaaaaaaaa @pickle:state:active
Feature: Reloaded
  @pickle:id:scnpaybbbbbbbbbb
  Scenario: Pay for the order
    Then payment is captured
`,
      )
      await editSpecification(page)
      await page.locator('.monaco-editor').waitFor()
      await waitForGherkinValue(page, 'Feature: Reloaded')
      expect(await gherkinValue(page)).toContain('Feature: Reloaded')
      await setGherkinValue(
        page,
        (await gherkinValue(page)).replace(
          'Feature: Reloaded',
          'Feature: Local edit',
        ),
      )
      await Bun.write(
        join(project, 'features', 'checkout.feature'),
        `# keep this comment
@pickle:id:speccheckaaaaaaaa @pickle:state:active
Feature: Disk edit
  @pickle:id:scnpaybbbbbbbbbb
  Scenario: Pay for the order
    Then payment is captured
`,
      )
      await page
        .getByRole('dialog', { name: 'Specification changed on disk' })
        .waitFor({
          timeout: 10_000,
        })
      expect(await gherkinValue(page)).toContain('Feature: Local edit')
      await page.getByRole('button', { name: 'Load from disk' }).click()
      await page
        .getByRole('dialog', { name: 'Specification changed on disk' })
        .waitFor({ state: 'hidden' })
      await waitForGherkinValue(page, 'Feature: Disk edit')
      expect(await gherkinValue(page)).toContain('Feature: Disk edit')
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio proposes AI Gherkin as a diff and writes accepted Specifications as drafts', async () => {
    const project = await createStudioProject('author-ai')
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      expect(await page.getByLabel('Active model').count()).toBe(0)
      await workbenchRail(page)
        .getByRole('button', { name: 'New Specification' })
        .click()
      const dialog = page.getByRole('dialog', { name: 'New Specification' })
      await dialog.getByRole('tab', { name: 'Describe it' }).click()
      await dialog
        .getByRole('textbox', { name: 'AI prompt' })
        .fill('Search the catalog')
      await dialog
        .getByRole('textbox', { name: 'Path' })
        .fill('features/search.feature')
      await dialog
        .getByRole('button', { name: 'Propose Specification' })
        .click()
      expect(
        await page.getByRole('region', { name: 'Source diff' }).textContent(),
      ).toContain('+Feature: Search')
      expect(
        await Bun.file(join(project, 'features', 'search.feature')).exists(),
      ).toBe(false)
      await page.getByRole('button', { name: 'Accept proposal' }).click()
      const createdDeadline = Date.now() + 10_000
      let created = false
      while (Date.now() < createdDeadline) {
        created = await Bun.file(
          join(project, 'features', 'search.feature'),
        ).exists()
        if (created) break
        await Bun.sleep(50)
      }
      expect(created).toBe(true)
      const written = await Bun.file(
        join(project, 'features', 'search.feature'),
      ).text()
      expect(written).toContain('@pickle:state:draft')
      expect(written).not.toContain('@pickle:state:active')
      await page
        .getByRole('heading', { name: 'Search', exact: true, level: 2 })
        .waitFor()
      expect(
        await page
          .getByRole('region', { name: 'Specification outline' })
          .count(),
      ).toBe(0)
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio edits Specification state, tags, and external links', async () => {
    const project = await createStudioProject('manage-metadata')
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      expect(
        await page
          .getByRole('region', { name: 'Specification metadata' })
          .count(),
      ).toBe(0)
      expect(
        await page.getByRole('button', { name: 'Edit metadata' }).count(),
      ).toBe(0)
      await editSpecification(page)
      await page
        .getByRole('region', { name: 'Specification metadata' })
        .waitFor()
      await setGherkinValue(
        page,
        (await gherkinValue(page)).replace(
          'Feature: Checkout',
          'Feature: Basket',
        ),
      )
      await page.getByRole('button', { name: 'Edit metadata' }).click()
      await page.getByRole('button', { name: 'draft', exact: true }).click()
      await page.getByLabel('Specification tags').fill('@checkout @regression')
      await page.getByLabel('Link namespace').fill('jira')
      await page.getByLabel('Link id').fill('PROJ-12')
      await page.getByRole('button', { name: 'Add link' }).click()
      await page.getByRole('button', { name: 'Apply metadata' }).click()
      expect(
        await page
          .getByRole('dialog', { name: 'Review Specification metadata' })
          .count(),
      ).toBe(0)
      expect(
        await Bun.file(join(project, 'features', 'checkout.feature')).text(),
      ).toContain('@pickle:state:active')
      await page.getByRole('button', { name: 'Save Specification' }).click()
      const deadline = Date.now() + 10_000
      let written = ''
      while (Date.now() < deadline) {
        written = await Bun.file(
          join(project, 'features', 'checkout.feature'),
        ).text()
        if (written.includes('@pickle:state:draft')) break
        await Bun.sleep(50)
      }
      expect(written).toContain('# keep this comment')
      expect(written).toContain('@pickle:state:draft')
      expect(written).not.toContain('@pickle:state:active')
      expect(written).toContain('@checkout')
      expect(written).toContain('@regression')
      expect(written).toContain('@jira:PROJ-12')
      expect(written).toContain('Feature: Basket')
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio creates named test suites and execution target profiles', async () => {
    const project = await createStudioProject('manage-config')
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('heading', { name: 'Test suites' }).waitFor()
      await page.getByLabel('Suite name').fill('smoke')
      await page.getByLabel('Suite paths').fill('features/**/*.feature')
      await page.getByLabel('Suite tag expression').fill('@smoke')
      await page.getByRole('combobox', { name: 'States' }).click()
      await page.getByRole('option', { name: 'Draft' }).click()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Save test suite' }).click()
      await page.getByRole('button', { name: 'smoke', exact: true }).waitFor()
      await page.getByRole('button', { name: 'New test suite' }).click()
      await page.getByLabel('Suite name').fill('checkout')
      await page.getByLabel('Suite paths').fill('features/checkout.feature')
      await page.getByRole('button', { name: 'Save test suite' }).click()
      await page
        .getByRole('button', { name: 'checkout', exact: true })
        .waitFor()
      await page.getByLabel('Profile id').fill('safari')
      await page.getByRole('combobox', { name: 'Adapter' }).click()
      await page
        .getByRole('option', { name: 'Custom (pickle.extensions.ts)' })
        .click()
      await page.getByLabel('Profile capabilities').fill('geolocation')
      await page
        .getByRole('button', { name: 'Save execution target profile' })
        .click()
      const deadline = Date.now() + 10_000
      let config = ''
      while (Date.now() < deadline) {
        config = await Bun.file(join(project, 'pickle.config.jsonc')).text()
        if (
          config.includes('"smoke"') &&
          config.includes('"checkout"') &&
          config.includes('"safari"')
        )
          break
        await Bun.sleep(50)
      }
      expect(config).toContain('"smoke"')
      expect(config).toContain('"checkout"')
      expect(config).toContain('"tagExpression": "@smoke"')
      expect(config).toContain('"safari"')
      expect(config).toContain('"geolocation"')
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio withholds the test-run action until the selection is valid', async () => {
    const project = await createStudioProject('validate-run')
    await Bun.write(
      join(project, 'features', 'checkout.feature'),
      `# keep this comment
@pickle:id:speccheckaaaaaaaa @pickle:state:active
Feature: Checkout
  @pickle:id:scnpaybbbbbbbbbb @pickle:requires:geolocation
  Scenario: Pay for the order
    Then payment is captured
`,
    )
    const { child, url } = await startStudio(project)
    const page = await browser.newPage()
    try {
      let configUpdateCount = 0
      await page.route('**/api/config', async (route) => {
        if (route.request().method() === 'PUT' && configUpdateCount++ === 0) {
          await Bun.sleep(500)
        }
        await route.continue()
      })
      await page.goto(url)
      expect(
        await page
          .getByRole('button', { name: 'Run all Specifications' })
          .isDisabled(),
      ).toBe(true)
      await page.keyboard.press('Meta+k')
      const palette = page.getByRole('dialog', { name: 'Studio commands' })
      const search = page.locator('[data-slot="command-input"]')
      await search.fill('run checkout')
      expect(
        await palette
          .getByRole('option')
          .filter({ hasText: 'Run Checkout' })
          .getAttribute('aria-disabled'),
      ).toBe('true')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'chrome' }).click()
      await page.getByLabel('Profile capabilities').fill('geolocation')
      await saveExecutionTargetProfile(page, 'chrome')
      await page.getByRole('button', { name: 'firefox' }).click()
      await page.getByLabel('Profile capabilities').fill('geolocation')
      await saveExecutionTargetProfile(page, 'firefox')
      await page.getByRole('button', { name: 'Specifications' }).click()
      const runSpecificationButton = page.getByRole('button', {
        name: 'Run all Specifications',
      })
      await runSpecificationButton.waitFor({ timeout: 20_000 })
      expect(await runSpecificationButton.isDisabled()).toBe(false)
      await page.keyboard.press('Meta+k')
      await search.fill('run checkout')
      expect(
        await palette
          .getByRole('option')
          .filter({ hasText: 'Run Checkout' })
          .getAttribute('aria-disabled'),
      ).toBe('false')
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio stores credentials in a keychain store and keeps references in project configuration', async () => {
    const project = await createStudioProject('manage-secrets')
    const keychain = join(project, 'keychain')
    const { child, url } = await startStudio(project, {
      PICKLE_KEYCHAIN_DIR: keychain,
    })
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page.getByRole('button', { name: 'Settings' }).click()
      expect(
        await page.getByRole('combobox', { name: 'Provider' }).textContent(),
      ).toContain('Anthropic')
      await page.getByLabel('API key').fill('sk-test-secret')
      await page.getByRole('button', { name: 'Save key' }).click()
      await page.getByText('ANTHROPIC_API_KEY (present)').waitFor({
        timeout: 10_000,
      })
      const config = await Bun.file(join(project, 'pickle.config.jsonc')).text()
      expect(config).toContain('ANTHROPIC_API_KEY')
      expect(config).toContain('keychain')
      expect(config).not.toContain('sk-test-secret')
      expect(await Bun.file(join(keychain, 'ANTHROPIC_API_KEY')).text()).toBe(
        'sk-test-secret',
      )
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)

  test('Studio shows Git diffs, commits after confirmation, and never pushes', async () => {
    const project = await createStudioProject('manage-git')
    const remote = join(fixture.workspace, 'manage-git-remote.git')
    Bun.spawnSync({ cmd: ['git', 'init', '--bare', remote] })
    Bun.spawnSync({
      cmd: ['git', 'init'],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: ['git', 'config', 'user.email', 'studio@example.test'],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: ['git', 'config', 'user.name', 'Studio Test'],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: ['git', 'config', 'commit.gpgsign', 'false'],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: ['git', 'add', 'features/checkout.feature', 'pickle.config.jsonc'],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: ['git', 'commit', '-m', 'initial'],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: ['git', 'remote', 'add', 'origin', remote],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: [
        'git',
        'remote',
        'add',
        'github',
        'git@github.com:example/pickle-spec.git',
      ],
      cwd: project,
    })
    const branch = currentGitBranch(project)
    Bun.spawnSync({
      cmd: ['git', 'update-ref', `refs/remotes/github/${branch}`, 'HEAD'],
      cwd: project,
    })
    Bun.spawnSync({
      cmd: ['git', 'branch', `--set-upstream-to=github/${branch}`],
      cwd: project,
    })
    await Bun.write(
      join(project, 'features', 'checkout.feature'),
      `# keep this comment
@pickle:id:speccheckaaaaaaaa @pickle:state:active
Feature: Basket
  @pickle:id:scnpaybbbbbbbbbb
  Scenario: Pay for the order
    Then payment is captured
`,
    )
    const ghLog = join(project, 'gh.log')
    const gh = join(project, 'bin', 'gh')
    await mkdir(join(project, 'bin'), { recursive: true })
    await Bun.write(
      gh,
      `#!/bin/sh
echo "$@" >> "$GH_LOG"
if echo " $* " | grep -q " push "; then exit 1; fi
if [ "$1" = "pr" ]; then
  echo "https://github.com/example/pickle-spec/pull/1"
  exit 0
fi
exit 0
`,
    )
    Bun.spawnSync({ cmd: ['chmod', '+x', gh] })
    const { child, url } = await startStudio(project, {
      PATH: `${join(project, 'bin')}:${Bun.env.PATH ?? ''}`,
      GH_LOG: ghLog,
    })
    const page = await browser.newPage()
    try {
      await page.goto(url)
      await page.getByRole('button', { name: 'Settings' }).click()
      await page.getByRole('heading', { name: 'Repository' }).waitFor()
      const changed = page
        .getByRole('listitem')
        .filter({ hasText: 'features/checkout.feature' })
      await changed.waitFor()
      await changed.getByRole('button', { name: 'Show diff' }).click()
      expect(
        await changed
          .getByRole('region', { name: 'features/checkout.feature diff' })
          .textContent(),
      ).toContain('Basket')
      await changed
        .getByRole('checkbox', { name: 'features/checkout.feature' })
        .click()
      await page.getByRole('button', { name: 'Stage selected' }).click()
      await changed.getByText('staged').waitFor()
      await page.getByLabel('Commit message').fill('Update Checkout')
      await page
        .getByRole('button', { name: 'Commit selected changes' })
        .click()
      await page
        .getByRole('dialog', { name: 'Commit selected changes?' })
        .waitFor()
      await page.getByRole('button', { name: 'Confirm commit' }).click()
      const log = await waitForCommitMessage(project, 'Update Checkout')
      expect(log).toBe('Update Checkout')
      const remoteHeads = Bun.spawnSync({
        cmd: ['git', 'ls-remote', remote, 'HEAD'],
      })
      expect(remoteHeads.stdout.toString().trim()).toBe('')
      await page.getByRole('button', { name: 'Create pull request' }).click()
      const ghInvoked = await waitForFileContent(ghLog, 'pr create --web')
      expect(ghInvoked).toContain('pr create --web')
      expect(ghInvoked).not.toContain('push')
    } finally {
      await page.close()
      child.kill()
      await child.exited
    }
  }, 60_000)
})

async function gherkinValue(page: Page): Promise<string> {
  return page.evaluate(() => {
    const editor = globalThis.monaco?.editor.getEditors()[0]
    return editor?.getValue() ?? ''
  })
}

async function waitForGherkinValue(
  page: Page,
  expected: string,
): Promise<void> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if ((await gherkinValue(page)).includes(expected)) return
    await Bun.sleep(50)
  }
}

function currentGitBranch(project: string): string {
  return (
    Bun.spawnSync({
      cmd: ['git', 'branch', '--show-current'],
      cwd: project,
    })
      .stdout.toString()
      .trim() || 'main'
  )
}

async function waitForCommitMessage(
  project: string,
  expected: string,
): Promise<string> {
  const deadline = Date.now() + 10_000
  let message = ''
  while (Date.now() < deadline) {
    message = Bun.spawnSync({
      cmd: ['git', 'log', '-1', '--pretty=%s'],
      cwd: project,
    })
      .stdout.toString()
      .trim()
    if (message === expected) return message
    await Bun.sleep(50)
  }
  return message
}

async function waitForFileContent(
  path: string,
  expected: string,
): Promise<string> {
  const deadline = Date.now() + 10_000
  let content = ''
  while (Date.now() < deadline) {
    if (await Bun.file(path).exists()) content = await Bun.file(path).text()
    if (content.includes(expected)) return content
    await Bun.sleep(50)
  }
  return content
}

async function setGherkinValue(page: Page, source: string) {
  await page.locator('.monaco-editor').waitFor()
  await page.evaluate((next) => {
    const editor = globalThis.monaco?.editor.getEditors()[0]
    editor?.setValue(next)
  }, source)
  await page.waitForFunction((expected) => {
    const editor = globalThis.monaco?.editor.getEditors()[0]
    return editor?.getValue() === expected
  }, source)
  await Bun.sleep(32)
}

async function finishedManifestCount(project: string): Promise<number> {
  const manifests = new Bun.Glob('*/manifest.json').scan({
    cwd: resolveLocalProjectStorage(project).runsDirectory,
    onlyFiles: true,
  })
  let finished = 0
  for await (const relativePath of manifests) {
    const manifest = testRunManifestSchema.parse(
      await Bun.file(
        join(resolveLocalProjectStorage(project).runsDirectory, relativePath),
      ).json(),
    )
    if (manifest.finishedAt) finished++
  }
  return finished
}

import {
  localBrowser,
  Stagehand,
  type BrowserContext,
  type Locator,
  type Page,
} from '@browserbasehq/stagehand'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import { stagehandFactory } from '../../../../src/adapter/automation/stagehand-factory'
import type { WebInstruction } from '../../../../src/execution-cache/web-execution-cache'

type LaunchedBrowser = Awaited<ReturnType<typeof localBrowser.launch>>

const browserOptions = {
  environment: 'local' as const,
  modelName: 'google/gemini-3.6-flash',
  modelApiKey: 'test-google-key',
}

async function openStagehandAutomation() {
  const fill = vi.fn(async (_value: string) => {})
  const locator = mock<Locator>({
    count: vi.fn(async () => 1),
    isVisible: vi.fn(async () => true),
    fill,
  })
  locator.first.mockReturnValue(locator)
  const page = mock<Page>()
  page.locator.mockReturnValue(locator)
  const context = mock<BrowserContext>({
    activePage: vi.fn(async () => page),
    cookies: vi.fn(async () => []),
    pages: vi.fn(async () => []),
    addInitScript: vi.fn(async () => {}),
  })
  const browser = mock<LaunchedBrowser>({
    context,
    close: vi.fn(async () => {}),
  })
  const stagehand = mock<Stagehand>({
    browser,
    close: vi.fn(async () => {}),
  })
  stagehand.observe.mockResolvedValue(
    mock<Awaited<ReturnType<Stagehand['observe']>>>({ data: [] }),
  )
  stagehand.extract.mockResolvedValue(
    mock<Awaited<ReturnType<Stagehand['extract']>>>({
      data: { meetsExpectation: true, actualState: 'Signed in' },
    }),
  )
  vi.spyOn(localBrowser, 'launch').mockResolvedValue(browser)
  vi.spyOn(Stagehand, 'create').mockResolvedValue(stagehand)
  const browserProcess = await stagehandFactory.launch({
    browser: browserOptions,
  })
  const automation = await browserProcess.openContext({
    browser: browserOptions,
  })
  return { automation, browserProcess, stagehand, page, locator, fill }
}

const secretFill: WebInstruction = {
  kind: 'fill',
  locator: { selector: { segments: [{ literal: '#password' }] } },
  value: { segments: [{ secret: 'ADMIN_PASSWORD' }] },
}

const noSecrets = new Map<string, string>()

describe('Stagehand secret handling', () => {
  afterEach(() => vi.restoreAllMocks())

  test('observes with placeholder variables and hides filled elements from later model calls', async () => {
    const canary = `canary-secret-${crypto.randomUUID()}`
    const { automation, browserProcess, stagehand, page, locator, fill } =
      await openStagehandAutomation()

    try {
      await automation.observe(
        'type %ADMIN_PASSWORD% into the password field',
        undefined,
        { secretNames: ['ADMIN_PASSWORD'] },
      )
      const firstOptions = stagehand.observe.mock.calls[0]?.[1]
      expect(firstOptions).toMatchObject({
        variables: {
          ADMIN_PASSWORD: {
            value: '%ADMIN_PASSWORD%',
            description: 'Secret supplied by Pickle Spec at run time',
          },
        },
      })
      expect(firstOptions).not.toHaveProperty('ignoreLocators')

      const execution = await automation.executeInstruction?.(
        secretFill,
        [],
        undefined,
        (name) => (name === 'ADMIN_PASSWORD' ? canary : undefined),
      )
      expect(execution?.success).toBe(true)
      expect(fill).toHaveBeenCalledWith(canary)

      await automation.observe('find the submit button')
      await automation.verify('the dashboard is visible')

      const laterObserve = stagehand.observe.mock.calls[1]?.[1]
      expect(laterObserve?.ignoreLocators).toEqual([locator])
      expect(laterObserve).not.toHaveProperty('variables')
      const extractOptions = stagehand.extract.mock.calls[0]?.[2]
      expect(extractOptions).toMatchObject({ ignoreLocators: [locator] })
      expect(page.locator.mock.calls).toContainEqual(['#password'])
      const modelText = JSON.stringify([
        stagehand.observe.mock.calls.map(([prompt, options]) => [
          prompt,
          options?.variables,
        ]),
        stagehand.extract.mock.calls.map(([prompt]) => prompt),
      ])
      expect(modelText).not.toContain(canary)
    } finally {
      await browserProcess.close()
    }
  })

  test('names a missing secret without exposing any value', async () => {
    const { automation, browserProcess, fill } = await openStagehandAutomation()

    try {
      await expect(
        automation.executeInstruction?.(secretFill, [], undefined, (name) =>
          noSecrets.get(name),
        ),
      ).rejects.toThrow(
        'Secret <secret:ADMIN_PASSWORD> has no value for this Test run',
      )
      expect(fill).not.toHaveBeenCalled()
    } finally {
      await browserProcess.close()
    }
  })
})

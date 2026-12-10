import { AxeBuilder } from '@axe-core/playwright'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { openTestRunStore } from '@pickle-spec/runner'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { configFileName } from '../../support/config-file'
import { StudioBrowserFixture } from '../support/studio-browser-fixture'

const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const modelKey = 'sk-e2e-studio-configure'

/**
 * The profile's model is an OpenAI-compatible endpoint served by the test's
 * application server, so Test key makes its real request without leaving
 * this machine.
 */
const initialConfig = (
  modelBaseUrl: string,
) => `// Managed from Pickle Spec Studio in this test.
export default {
  schemaVersion: 1,
  specifications: 'features/**/*.feature',
  executionTargetProfiles: {
    // The built-in web target.
    web: {
      adapter: 'web',
      web: {
        baseUrl: 'http://127.0.0.1:9/', // replaced from Settings
        browser: {
          model: {
            name: 'e2e-model',
            baseURL: '${modelBaseUrl}',
            apiKeyEnv: 'E2E_MODEL_KEY',
          },
          headless: true,
        },
      },
    },
  },
}
`

/** A controlled browser automation: no model calls, real page fetches. */
const controlledExtensions = `
export default {
  webAutomationFactory: {
    async launch(input) {
      if (input.browser?.modelApiKey !== process.env.PICKLE_E2E_EXPECTED_MODEL_KEY) {
        throw new Error('The stored model key was not supplied to the web target')
      }
      let page = ''
      return {
        async openContext() {
          return {
            async navigate(url) { page = await (await fetch(url)).text() },
            async observe() { return [] },
            async act() { return { success: true } },
            async verify() {
              return {
                meetsExpectation: page.includes('Pickle shop'),
                actualState: page,
              }
            },
            async readIsolationState() {
              return { cookieCount: 0, storageKeyCount: 0 }
            },
            async screenshot() { return new Uint8Array([137, 80, 78, 71]) },
            async close() {},
          }
        },
        async close() {},
      }
    },
  },
}
`

async function seriousViolations(page: Page) {
  await page.waitForFunction(() =>
    globalThis.document
      .getAnimations()
      .every((animation) => animation.playState !== 'running'),
  )
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze()
  return results.violations
    .filter(
      (violation) =>
        violation.impact === 'serious' || violation.impact === 'critical',
    )
    .map((violation) => violation.id)
}

async function focusedElementId(page: Page): Promise<string | undefined> {
  return page.evaluate(() => globalThis.document.activeElement?.id)
}

async function waitForConfigText(path: string, expected: string) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if ((await Bun.file(path).text()).includes(expected)) return
    await Bun.sleep(50)
  }
  throw new Error(`Timed out waiting for ${expected} in ${path}`)
}

describe('Studio configures a project without editing files', () => {
  const fixture = new StudioBrowserFixture()
  let browser: Browser

  beforeAll(async () => {
    await fixture.setup()
    browser = fixture.browser
  }, 120_000)

  afterAll(async () => {
    await fixture.teardown()
  }, 15_000)

  test('edits the base URL and model key in Settings, then runs green', async () => {
    const modelRequests: (string | null)[] = []
    const application = Bun.serve({
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === '/v1/chat/completions') {
          const authorization = request.headers.get('authorization')
          modelRequests.push(authorization)
          return authorization === `Bearer ${modelKey}`
            ? Response.json({
                choices: [
                  { message: { content: 'OK' }, finish_reason: 'stop' },
                ],
              })
            : Response.json(
                { error: { message: 'invalid key' } },
                { status: 401 },
              )
        }
        return new Response('<title>Shop</title><h1>Pickle shop</h1>', {
          headers: { 'content-type': 'text/html' },
        })
      },
    })
    const project = await fixture.createProject('configure-web')
    await rm(join(project, 'features', 'checkout.feature'))
    await Bun.write(
      join(project, 'features', 'home.feature'),
      `@pickle:state:active
Feature: Home page

  Scenario: Visitor opens the home page
    Given I am on the home page
    Then "Pickle shop" should be visible
`,
    )
    const configPath = join(project, configFileName)
    await Bun.write(configPath, initialConfig(`${application.url.origin}/v1`))
    await Bun.write(join(project, 'pickle.extensions.ts'), controlledExtensions)
    const keychain = join(project, 'keychain')
    const { child, url } = await fixture.start(project, {
      E2E_MODEL_KEY: '',
      ANTHROPIC_API_KEY: '',
      OPENAI_API_KEY: '',
      GEMINI_API_KEY: '',
      GOOGLE_API_KEY: '',
      GOOGLE_GENERATIVE_AI_API_KEY: '',
      PICKLE_KEYCHAIN_DIR: keychain,
      PICKLE_CACHE_ROOT: join(project, '.test-execution-cache'),
      PICKLE_E2E_EXPECTED_MODEL_KEY: modelKey,
    })
    const page = await (await browser.newContext()).newPage()
    try {
      await page.goto(url)
      const guide = page.getByRole('region', {
        name: 'Run your first green Scenario',
      })
      await guide.getByText('Setup needed', { exact: true }).waitFor()

      // A dismissed guide comes back from the command palette with focus.
      await guide
        .getByRole('button', { name: 'Dismiss first-run guide' })
        .click()
      await guide.waitFor({ state: 'hidden' })
      await page.keyboard.press('ControlOrMeta+k')
      await page
        .getByRole('dialog', { name: 'Studio commands' })
        .getByRole('option', { name: 'Show first-run guide' })
        .click()
      await guide.waitFor()
      await page.waitForFunction(
        () => globalThis.document.activeElement?.id === 'first-run-title',
      )

      // The blocked credential check links to the exact Settings field.
      await guide.getByRole('button', { name: 'Add a model key' }).click()
      await page.waitForURL(/\/settings#credential-key$/)
      await page.waitForFunction(
        () => globalThis.document.activeElement?.id === 'credential-key',
      )
      expect(
        await page.getByRole('combobox', { name: 'Provider' }).textContent(),
      ).toContain('Other variable')
      await page.getByText('Stored as E2E_MODEL_KEY.').waitFor()
      await page.keyboard.type(modelKey)
      await page.getByRole('button', { name: 'Save key' }).click()
      await page.getByText('E2E_MODEL_KEY (present)').waitFor()
      expect(await page.getByLabel('API key').inputValue()).toBe('')

      await page.getByRole('button', { name: 'Test key' }).click()
      const check = page.getByRole('list', { name: 'Credential check' })
      await check
        .getByText(
          'Model "openai-compatible/e2e-model" answered and accepted the API key.',
        )
        .waitFor()
      expect(modelRequests).toEqual([`Bearer ${modelKey}`])
      expect(await page.content()).not.toContain(modelKey)

      // Base URL is written back to the profile without losing comments.
      await page.getByLabel('Web base URL').fill(application.url.href)
      await page
        .getByRole('button', { name: 'Save execution target profile' })
        .click()
      await page
        .getByRole('dialog')
        .filter({ hasText: 'Execution target profile saved' })
        .last()
        .waitFor({ timeout: 10_000 })
      await waitForConfigText(configPath, application.url.href)
      const config = await Bun.file(configPath).text()
      expect(config).toContain(
        '// Managed from Pickle Spec Studio in this test.',
      )
      expect(config).toContain('// The built-in web target.')
      expect(config).toContain(
        `baseUrl: '${application.url.href}', // replaced from Settings`,
      )
      expect(config).toContain('headless: true,')
      expect(config).toContain("keychain: 'E2E_MODEL_KEY'")
      expect(config).not.toContain(modelKey)
      expect(await Bun.file(join(keychain, 'E2E_MODEL_KEY')).text()).toBe(
        modelKey,
      )
      expect(await focusedElementId(page)).not.toBe('credential-key')
      expect(await seriousViolations(page)).toEqual([])

      await page
        .getByRole('button', { name: 'Specifications', exact: true })
        .click()
      await page.getByRole('heading', { name: 'Home page', level: 2 }).waitFor()
      const run = page
        .getByRole('group', { name: 'Run controls' })
        .getByRole('button', { name: 'Run Specification' })
      await page.waitForFunction(
        (element) => element instanceof HTMLButtonElement && !element.disabled,
        await run.elementHandle(),
        { timeout: 20_000 },
      )
      await run.click()
      await page
        .getByRole('button', {
          name: /Visitor opens the home page.*web.*passed/,
        })
        .first()
        .waitFor({ timeout: 30_000 })

      const store = openTestRunStore({ root: project })
      const [summary] = await store.list()
      expect(summary?.state).toBe('passed')
      expect(summary?.executionTargetProfileIds).toEqual(['web'])
    } finally {
      await page.context().close()
      child.kill()
      await child.exited
      await application.stop(true)
    }
  }, 120_000)
})

import { localBrowser, Stagehand } from '@browserbasehq/stagehand'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createStagehandAutomation } from '../../../src/adapter/automation/stagehand-automation'
import type { WebAutomation } from '../../../src/adapter/automation/web-automation'
import { createWebEvidenceCollector } from '../../../src/evidence/web-evidence'
import type { WebInstruction } from '../../../src/execution-cache/web-execution-cache'
import { bundledChromium } from '../support/bundled-chromium'

type LaunchedBrowser = Awaited<ReturnType<typeof localBrowser.launch>>

const chromium = bundledChromium()

const loginPage = `<!doctype html>
<html><body>
  <h1>Sign in</h1>
  <label for="user">Account number</label>
  <input id="user" type="text" />
  <label for="password">Password</label>
  <input id="password" type="password" />
  <label for="note">Note</label>
  <input id="note" type="text" />
  <button id="submit" type="button">Sign in</button>
</body></html>`

function fillSecret(selector: string, name: string): WebInstruction {
  return {
    kind: 'fill',
    locator: { selector: { segments: [{ literal: selector }] } },
    value: { segments: [{ secret: name }] },
  }
}

describe.skipIf(chromium === undefined)(
  'Stagehand model input with secret handles (bundled Chromium)',
  () => {
    const requests: unknown[] = []
    const passwordCanary = `canary-password-${crypto.randomUUID()}`
    const accountCanary = `canary-account-${crypto.randomUUID()}`
    const controlValue = `visible-control-${crypto.randomUUID()}`
    let browser: LaunchedBrowser
    let stagehand: Stagehand
    let automation: WebAutomation

    beforeAll(async () => {
      browser = await localBrowser.launch({
        executablePath: chromium,
        headless: true,
      })
      stagehand = await Stagehand.create({
        browser,
        logging: { level: 'off', format: 'json' },
        selfHeal: false,
        model: {
          async generate(request) {
            requests.push(request)
            throw new Error('Recorded model request; no model is called')
          },
        },
      })
      automation = await createStagehandAutomation(
        browser,
        stagehand,
        {
          navigationTimeoutMs: 15_000,
          observeTimeoutMs: 15_000,
          actTimeoutMs: 15_000,
        },
        createWebEvidenceCollector(),
      )
      await automation.navigate(
        `data:text/html,${encodeURIComponent(loginPage)}`,
      )
    }, 60_000)

    afterAll(async () => {
      await stagehand?.close().catch(() => {})
      await browser?.close().catch(() => {})
    })

    test('never sends a filled secret to the model', async () => {
      const secrets = (name: string) =>
        ({ ACCOUNT: accountCanary, ADMIN_PASSWORD: passwordCanary })[name]

      const account = await automation.executeInstruction?.(
        fillSecret('#user', 'ACCOUNT'),
        [],
        undefined,
        secrets,
      )
      const password = await automation.executeInstruction?.(
        fillSecret('#password', 'ADMIN_PASSWORD'),
        [],
        undefined,
        secrets,
      )
      // Control: a non-secret typed value does reach the model snapshot, so
      // the absence assertions below are meaningful.
      await automation.executeInstruction?.(
        {
          kind: 'fill',
          locator: { selector: { segments: [{ literal: '#note' }] } },
          value: { segments: [{ literal: controlValue }] },
        },
        [],
      )
      expect(account?.success).toBe(true)
      expect(password?.success).toBe(true)

      await automation
        .observe(
          'find the %ADMIN_PASSWORD% field and the submit button',
          undefined,
          {
            secretNames: ['ADMIN_PASSWORD'],
          },
        )
        .catch(() => [])
      await automation.observe('find the account number field').catch(() => [])
      await automation.verify('the sign in form is filled in').catch(() => {})

      expect(requests.length).toBeGreaterThan(0)
      const serialized = JSON.stringify(requests)
      expect(serialized).toContain('Sign in')
      expect(serialized).toContain('%ADMIN_PASSWORD%')
      expect(serialized).toContain(controlValue)
      expect(serialized).not.toContain(passwordCanary)
      expect(serialized).not.toContain(accountCanary)
    }, 60_000)
  },
)

test.runIf(chromium === undefined)(
  'Stagehand model input canary is skipped: Chromium not found',
  () => {
    // An environmental skip is not a pass; the evidence must be re-run with
    // PICKLE_TEST_CHROMIUM or a Playwright Chromium install.
    expect(chromium).toBeUndefined()
  },
)

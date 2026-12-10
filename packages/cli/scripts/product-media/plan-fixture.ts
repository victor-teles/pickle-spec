import { join } from 'node:path'
import {
  type ExecutionCacheKey,
  openLocalExecutionCache,
  serializeExecutionCacheEnvelope,
} from '@pickle-spec/runner'
import { parseSpecification, scenarioRevision } from '@pickle-spec/spec'
import {
  parseWebExecutionCachePayload,
  resolveFidelityPolicy,
  type WebExecutionCachePayload,
  webTargetConfigurationFingerprint,
} from '@pickle-spec/web'
import type { MediaProject } from './media-project'

/**
 * Studio's Plan tab reads web Execution cache entries only. This seeds one
 * entry for a web profile, the same way the Studio E2E plan fixtures do, so the
 * Plan tab can be shown without a model run. The plan is authored here; it was
 * not recorded from a live browser.
 */
export const planScenario =
  'Customer cancels checkout before entering information'

const web = { baseUrl: 'https://www.saucedemo.com/' }
const applicationRevision = 'storefront-demo'

const literal = (value: string) => ({ segments: [{ literal: value }] })
const testId = (id: string) => ({ selector: literal(`[data-test="${id}"]`) })

const planPayload: WebExecutionCachePayload = {
  schemaVersion: 1,
  steps: [
    { instructions: [{ kind: 'navigate', url: literal(web.baseUrl) }] },
    {
      instructions: [
        {
          kind: 'fill',
          locator: testId('username'),
          value: literal('standard_user'),
        },
        {
          kind: 'fill',
          locator: testId('password'),
          value: literal('secret_sauce'),
        },
        { kind: 'click', locator: testId('login-button') },
      ],
    },
    {
      instructions: [
        { kind: 'click', locator: testId('add-to-cart-sauce-labs-backpack') },
      ],
    },
    {
      instructions: [{ kind: 'click', locator: testId('shopping-cart-link') }],
    },
    { instructions: [{ kind: 'click', locator: testId('checkout') }] },
    {
      instructions: [
        {
          kind: 'text-equals',
          locator: testId('title'),
          expected: literal('Checkout: Your Information'),
        },
      ],
    },
    { instructions: [{ kind: 'click', locator: testId('cancel') }] },
    {
      instructions: [
        {
          kind: 'text-equals',
          locator: testId('title'),
          expected: literal('Your Cart'),
        },
      ],
    },
    {
      instructions: [
        {
          kind: 'count-equals',
          locator: testId('inventory-item'),
          expected: 1,
        },
      ],
    },
  ],
}

/** Switches the project to a web profile and seeds the Plan tab's cache entry. */
export async function seedWebPlan(project: MediaProject): Promise<void> {
  await Bun.write(
    join(project.root, 'pickle.config.ts'),
    `export default ${JSON.stringify(
      {
        schemaVersion: 1,
        specifications: 'features/checkout.feature',
        applicationRevision,
        executionTargetProfiles: { web: { adapter: 'web', web } },
      },
      undefined,
      2,
    )}\n`,
  )
  const uri = 'features/checkout.feature'
  const specification = parseSpecification({
    uri,
    source: await Bun.file(join(project.root, uri)).text(),
  })
  const scenario = specification.scenarios.find(
    (candidate) => candidate.name === planScenario,
  )
  if (!scenario?.id) {
    throw new Error(`${uri} has no Scenario named "${planScenario}"`)
  }
  const cache = await openLocalExecutionCache({
    projectRoot: project.root,
    cacheRoot: project.cacheRoot,
  })
  const key: ExecutionCacheKey = {
    projectKey: cache.projectKey,
    scenarioId: scenario.id,
    scenarioRevision: scenarioRevision(scenario),
    executionTargetProfileId: 'web',
    targetConfigurationFingerprint: webTargetConfigurationFingerprint({
      options: web,
      behavior: {},
      fidelity: resolveFidelityPolicy(web),
    }),
    applicationRevision,
    adapterKind: 'web',
    adapterCacheSchemaVersion: '1',
  }
  await cache.write(
    serializeExecutionCacheEnvelope(
      {
        schemaVersion: 2,
        key,
        requiredVariables: [],
        adapterPayload: planPayload,
      },
      {
        adapterKind: 'web',
        adapterCacheSchemaVersion: '1',
        parse: parseWebExecutionCachePayload,
        prefixStepCount: (payload) => payload.steps.length,
      },
    ),
    { sourceRunId: 'product-media-seed', evaluationInferenceCount: 0 },
  )
}

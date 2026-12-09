import type { CredentialStore } from '@pickle-spec/studio'
import {
  type BrowserOptions,
  browserModelApiKeyEnvNames,
  checkModelAccess,
  type ModelCheckResult,
} from '@pickle-spec/web'
import { type PickleConfig, webProfileOptions } from '../configuration/config'
import { resolveConfigSecrets } from '../configuration/secrets'
import type { ProfileEnvironmentDiagnostic } from './project-environment'

export interface ModelCheckDependencies {
  /** Opens the credential store; called only when the project declares secrets. */
  credentials(): Promise<Pick<CredentialStore, 'get'>>
  /** Names of declared secrets that Specifications use as `<secret:NAME>`. */
  secretHandleNames(config: PickleConfig): Promise<ReadonlySet<string>>
  check(browser: BrowserOptions | undefined): Promise<ModelCheckResult>
}

function remediation(
  result: ModelCheckResult,
  browser: BrowserOptions | undefined,
): string {
  const variables = browserModelApiKeyEnvNames(browser)
  const keyPlace = variables.length
    ? `${variables.join(' or ')} or Studio → Settings → Credentials`
    : 'Studio → Settings → Credentials'
  const setting = browser?.model
    ? 'web.browser.model.name'
    : 'web.browser.modelName'
  switch (result.status) {
    case 'missing-key':
      return `Set the key in ${keyPlace}, then run pickle doctor --check-model again.`
    case 'rejected-key':
      return `Replace the key in ${keyPlace}; check that it belongs to this provider and is active.`
    case 'unknown-model':
      return `Correct ${setting}, or check that your account can use this model.`
    default:
      return 'Check the endpoint, the network, and the provider status, then run pickle doctor --check-model again.'
  }
}

/** Profiles that share a model, endpoint, and key need only one request. */
function requestIdentity(browser: BrowserOptions | undefined): string {
  return JSON.stringify([
    browser?.model ?? browser?.modelName,
    browser?.environment,
    browser?.modelApiKey,
  ])
}

/**
 * `pickle doctor --check-model` and Studio "Test key": one real, minimal
 * request per distinct model and key of the web profiles. Results name
 * profiles, models, and variables only; key values never leave this process.
 */
export async function diagnoseModelAccess(
  config: PickleConfig,
  dependencies: ModelCheckDependencies,
): Promise<ProfileEnvironmentDiagnostic[]> {
  const resolved = config.secrets
    ? await resolveConfigSecrets(
        config,
        await dependencies.credentials(),
        await dependencies.secretHandleNames(config),
      )
    : config
  const groups = new Map<
    string,
    { browser: BrowserOptions | undefined; profileIds: string[] }
  >()
  for (const { id, web } of webProfileOptions(resolved)) {
    const identity = requestIdentity(web.browser)
    const group = groups.get(identity)
    if (group) group.profileIds.push(id)
    else groups.set(identity, { browser: web.browser, profileIds: [id] })
  }
  return Promise.all(
    [...groups.values()].map(async ({ browser, profileIds }) => {
      const result = await dependencies.check(browser)
      const diagnostic: ProfileEnvironmentDiagnostic['diagnostic'] =
        result.status === 'accepted' || result.status === 'skipped'
          ? { id: 'web.model-check', kind: 'ready', message: result.message }
          : {
              id: 'web.model-check',
              kind: 'blocked',
              message: result.message,
              remediation: [{ summary: remediation(result, browser) }],
            }
      return { profileIds, diagnostic }
    }),
  )
}

export function defaultModelCheckDependencies(
  secretHandleNames: ModelCheckDependencies['secretHandleNames'],
): ModelCheckDependencies {
  return {
    async credentials() {
      const { createCredentialStore } = await import('@pickle-spec/studio')
      return createCredentialStore()
    },
    secretHandleNames,
    check: (browser) => checkModelAccess(browser),
  }
}

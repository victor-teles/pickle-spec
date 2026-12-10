import type { CredentialStore } from '@pickle-spec/studio'
import {
  browserModelApiKeyEnvNames,
  browserModelLabel,
  browserModelNeedsApiKey,
  browserProviderId,
} from '@pickle-spec/web'
import { loadProjectSpecifications } from '../run/project-run/inputs'
import {
  defaultSpecificationGlob,
  loadConfig,
  type PickleConfig,
  webProfileOptions,
} from './config'

type CredentialReader = Pick<CredentialStore, 'get'>

function environmentModelApiKey(envNames: readonly string[]): boolean {
  return envNames.some((name) => Boolean(process.env[name]?.trim()))
}

/**
 * Finds a stored model key for a web profile. A credential named after the
 * provider's environment variable wins; otherwise the first stored credential
 * is used, matching credentials saved under a custom name. A secret that a
 * step references as `<secret:NAME>` is application data, never a model key.
 */
async function storedModelApiKey(
  config: PickleConfig,
  credentials: CredentialReader,
  envNames: readonly string[],
  handleNames: ReadonlySet<string>,
): Promise<string | undefined> {
  const secrets = Object.entries(config.secrets ?? {})
    .filter(([name]) => !handleNames.has(name))
    .toSorted(
      ([left], [right]) =>
        Number(envNames.includes(right)) - Number(envNames.includes(left)),
    )
  for (const [name, ref] of secrets) {
    const value =
      process.env[name]?.trim() || (await credentials.get(ref.keychain))
    if (value) return value
  }
  return undefined
}

/**
 * Supplies stored model credentials to every web execution target profile
 * that has no configured or environment key.
 */
export async function resolveConfigSecrets(
  config: PickleConfig,
  credentials: CredentialReader,
  handleNames: ReadonlySet<string> = new Set(),
): Promise<PickleConfig> {
  const profiles = config.executionTargetProfiles
  if (!profiles || !config.secrets) return config
  const resolved = { ...profiles }
  for (const { id, web } of webProfileOptions(config)) {
    if (web.browser?.modelApiKey) continue
    if (!browserModelNeedsApiKey(web.browser)) continue
    const envNames = browserModelApiKeyEnvNames(web.browser)
    if (environmentModelApiKey(envNames)) continue
    const modelApiKey = await storedModelApiKey(
      config,
      credentials,
      envNames,
      handleNames,
    )
    if (!modelApiKey) continue
    resolved[id] = {
      ...resolved[id],
      adapter: 'web',
      web: { ...web, browser: { ...web.browser, modelApiKey } },
    }
  }
  return { ...config, executionTargetProfiles: resolved }
}

/**
 * Loads configuration for a CLI command and supplies credentials stored by
 * Studio. The credential store is only opened when the project references one.
 */
export async function loadConfigWithStoredSecrets(
  configPath?: string,
  root = process.cwd(),
): Promise<PickleConfig> {
  const config = await loadConfig(configPath, root)
  if (!config.secrets) return config
  const { createCredentialStore } = await import('@pickle-spec/studio')
  return resolveConfigSecrets(
    config,
    createCredentialStore(),
    await projectSecretHandleNames(config, root),
  )
}

/**
 * Names of declared secrets that the project's Specifications reference as
 * `<secret:NAME>` handles. Invalid Specifications fail the run later, so they
 * add no names here.
 */
export async function projectSecretHandleNames(
  config: PickleConfig,
  root: string,
): Promise<Set<string>> {
  if (!config.secrets) return new Set()
  try {
    const specifications = await loadProjectSpecifications(
      config.specifications ?? defaultSpecificationGlob,
      config.language,
      root,
    )
    return new Set(
      specifications.flatMap((specification) =>
        specification.scenarios.flatMap(
          (scenario) => scenario.secretNames ?? [],
        ),
      ),
    )
  } catch {
    return new Set()
  }
}

export interface MissingModelCredential {
  profileId: string
  modelName: string
  envNames: readonly string[]
}

/** Lists web profiles whose model has no configured, environment, or stored key. */
export async function missingModelCredentials(
  config: PickleConfig,
  credentials: Pick<CredentialStore, 'has'>,
): Promise<MissingModelCredential[]> {
  const missing: MissingModelCredential[] = []
  for (const { id, web } of webProfileOptions(config)) {
    if (web.browser?.modelApiKey?.trim()) continue
    if (!browserModelNeedsApiKey(web.browser)) continue
    if (
      !web.browser?.model &&
      browserProviderId(web.browser) === 'browserbase'
    ) {
      continue
    }
    const envNames = browserModelApiKeyEnvNames(web.browser)
    if (environmentModelApiKey(envNames)) continue
    if (await hasStoredCredential(config, credentials)) continue
    missing.push({
      profileId: id,
      modelName: browserModelLabel(web.browser),
      envNames,
    })
  }
  return missing
}

async function hasStoredCredential(
  config: PickleConfig,
  credentials: Pick<CredentialStore, 'has'>,
): Promise<boolean> {
  for (const [name, ref] of Object.entries(config.secrets ?? {})) {
    if (process.env[name]?.trim() || (await credentials.has(ref.keychain))) {
      return true
    }
  }
  return false
}

export function missingModelCredentialMessage(
  missing: MissingModelCredential,
): string {
  const variable = missing.envNames[0]
  const setting = variable
    ? `Set ${missing.envNames.join(' or ')} in .env`
    : 'Set web.browser.modelApiKey'
  return (
    `Execution target profile "${missing.profileId}" uses model "${missing.modelName}" without an API key. ` +
    `${setting}, or store the key in pickle studio → Settings → Credentials.`
  )
}

/** Where a Scenario step references a `<secret:NAME>` handle. */
export interface SecretHandleReference {
  name: string
  uri: string
  line?: number
}

function environmentSecret(name: string): string | undefined {
  const value = process.env[name]
  return value?.trim() ? value : undefined
}

/** A declared secret: the environment variable first, then its stored credential. */
export async function declaredSecretValue(
  config: Pick<PickleConfig, 'secrets'>,
  name: string,
  credentials: CredentialReader,
): Promise<string | undefined> {
  const environment = environmentSecret(name)
  if (environment !== undefined) return environment
  const keychain = config.secrets?.[name]?.keychain
  if (keychain === undefined) return undefined
  const stored = await credentials.get(keychain)
  return stored?.trim() ? stored : undefined
}

export function missingSecretHandleMessage(
  reference: SecretHandleReference,
): string {
  const location =
    reference.line === undefined
      ? reference.uri
      : `${reference.uri}:${reference.line}`
  return (
    `Secret "${reference.name}" is referenced by ${location} but has no value. ` +
    `Set ${reference.name} in the environment or store it in pickle studio → Settings → Credentials.`
  )
}

/**
 * Resolves each referenced secret handle once: the environment variable
 * `NAME` first, then the credential store entry `secrets.NAME.keychain`.
 * A missing value throws a message that names the handle, never a value.
 */
export async function resolveSecretHandleValues(
  config: Pick<PickleConfig, 'secrets'>,
  references: readonly SecretHandleReference[],
  credentials: CredentialReader,
): Promise<Map<string, string>> {
  const values = new Map<string, string>()
  for (const reference of references) {
    if (values.has(reference.name)) continue
    const value = await declaredSecretValue(config, reference.name, credentials)
    if (value === undefined) {
      throw new Error(missingSecretHandleMessage(reference))
    }
    values.set(reference.name, value)
  }
  return values
}

/** Lists the values of every declared secret this process can resolve. */
export async function declaredSecretValues(
  config: Pick<PickleConfig, 'secrets'>,
  credentials: CredentialReader,
): Promise<string[]> {
  const values: string[] = []
  for (const name of Object.keys(config.secrets ?? {})) {
    const value = await declaredSecretValue(config, name, credentials)
    if (value !== undefined) values.push(value)
  }
  return values
}

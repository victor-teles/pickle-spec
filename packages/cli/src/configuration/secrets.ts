import type { CredentialStore } from '@pickle-spec/studio'
import { defaultModelName, modelApiKeyEnvNames } from '@pickle-spec/web'
import { loadConfig, type PickleConfig, webProfileOptions } from './config'

type CredentialReader = Pick<CredentialStore, 'get'>

function environmentModelApiKey(envNames: readonly string[]): boolean {
  return envNames.some((name) => Boolean(process.env[name]?.trim()))
}

/**
 * Finds a stored model key for a web profile. A credential named after the
 * provider's environment variable wins; otherwise the first stored credential
 * is used, matching credentials saved under a custom name.
 */
async function storedModelApiKey(
  config: PickleConfig,
  credentials: CredentialReader,
  envNames: readonly string[],
): Promise<string | undefined> {
  const secrets = Object.entries(config.secrets ?? {}).toSorted(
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
): Promise<PickleConfig> {
  const profiles = config.executionTargetProfiles
  if (!profiles || !config.secrets) return config
  const resolved = { ...profiles }
  for (const { id, web } of webProfileOptions(config)) {
    if (web.browser?.modelApiKey) continue
    const envNames = modelApiKeyEnvNames(web.browser?.modelName)
    if (environmentModelApiKey(envNames)) continue
    const modelApiKey = await storedModelApiKey(config, credentials, envNames)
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
  return resolveConfigSecrets(config, createCredentialStore())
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
    if (web.browser?.environment === 'browserbase') continue
    const envNames = modelApiKeyEnvNames(web.browser?.modelName)
    if (environmentModelApiKey(envNames)) continue
    if (await hasStoredCredential(config, credentials)) continue
    missing.push({
      profileId: id,
      modelName: web.browser?.modelName ?? defaultModelName,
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

import type { Specification } from '@pickle-spec/spec'
import type { CredentialStore } from '@pickle-spec/studio'
import {
  defaultSpecificationGlob,
  type PickleConfig,
  webProfileOptions,
} from '../configuration/config'
import {
  missingModelCredentialMessage,
  missingModelCredentials,
  missingSecretHandleMessage,
  type SecretHandleReference,
} from '../configuration/secrets'
import { loadProjectSpecifications } from '../run/project-run/inputs'
import type { ProfileEnvironmentDiagnostic } from './project-environment'

const applicationProbeTimeoutMs = 3000

export interface SetupCheckDependencies {
  credentials(): Promise<Pick<CredentialStore, 'has'>>
  /** Resolves when the URL answers with any HTTP response. */
  reachable(url: string): Promise<boolean>
  /** Loads the project's Specifications to check `<secret:NAME>` handles. */
  specifications?(config: PickleConfig): Promise<readonly Specification[]>
}

async function projectCredentials(): Promise<Pick<CredentialStore, 'has'>> {
  const { createCredentialStore } = await import('@pickle-spec/studio')
  return createCredentialStore()
}

async function applicationReachable(url: string): Promise<boolean> {
  try {
    await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(applicationProbeTimeoutMs),
    })
    return true
  } catch {
    return false
  }
}

/** Loads the Specifications a project run would discover under `root`. */
export function projectSpecificationLoader(
  root: string,
): (config: PickleConfig) => Promise<readonly Specification[]> {
  return (config) =>
    loadProjectSpecifications(
      config.specifications ?? defaultSpecificationGlob,
      config.language,
      root,
    )
}

export const defaultSetupCheckDependencies: SetupCheckDependencies = {
  credentials: projectCredentials,
  reachable: applicationReachable,
  specifications: projectSpecificationLoader(process.cwd()),
}

const noStoredCredentials: Pick<CredentialStore, 'has'> = {
  async has() {
    return false
  },
}

/** The model key check `pickle doctor` runs for every web profile. */
export async function diagnoseModelCredentials(
  config: PickleConfig,
  dependencies: Pick<
    SetupCheckDependencies,
    'credentials'
  > = defaultSetupCheckDependencies,
): Promise<ProfileEnvironmentDiagnostic[]> {
  const profileIds = webProfileOptions(config).map(({ id }) => id)
  if (profileIds.length === 0) return []
  const credentials = config.secrets
    ? await dependencies.credentials()
    : noStoredCredentials
  const missing = await missingModelCredentials(config, credentials)
  const ready = profileIds.filter(
    (id) => !missing.some((item) => item.profileId === id),
  )
  const diagnostics: ProfileEnvironmentDiagnostic[] = missing.map((item) => ({
    profileIds: [item.profileId],
    diagnostic: {
      id: 'web.model-credential',
      kind: 'blocked',
      message: `No API key for model "${item.modelName}"`,
      remediation: [{ summary: missingModelCredentialMessage(item) }],
    },
  }))
  if (ready.length > 0) {
    diagnostics.unshift({
      profileIds: ready,
      diagnostic: {
        id: 'web.model-credential',
        kind: 'ready',
        message: 'A model API key is available.',
      },
    })
  }
  return diagnostics
}

function httpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const { protocol } = new URL(value)
  return protocol === 'http:' || protocol === 'https:'
}

async function applicationDiagnostics(
  config: PickleConfig,
  dependencies: SetupCheckDependencies,
): Promise<ProfileEnvironmentDiagnostic[]> {
  const profilesByUrl = new Map<string, string[]>()
  for (const { id, web } of webProfileOptions(config)) {
    if (!httpUrl(web.baseUrl)) continue
    profilesByUrl.set(web.baseUrl, [
      ...(profilesByUrl.get(web.baseUrl) ?? []),
      id,
    ])
  }
  return Promise.all(
    [...profilesByUrl].map(async ([url, profileIds]) => ({
      profileIds,
      diagnostic: await applicationDiagnostic(config, url, dependencies),
    })),
  )
}

async function applicationDiagnostic(
  config: PickleConfig,
  url: string,
  dependencies: SetupCheckDependencies,
): Promise<ProfileEnvironmentDiagnostic['diagnostic']> {
  if (await dependencies.reachable(url)) {
    return {
      id: 'web.application',
      kind: 'ready',
      message: `${url} responds.`,
    }
  }
  if (config.server?.command) {
    return {
      id: 'web.application',
      kind: 'ready',
      message: `${url} is not running; pickle run starts it with "${config.server.command}".`,
    }
  }
  return {
    id: 'web.application',
    kind: 'blocked',
    message: `${url} does not respond`,
    remediation: [
      {
        summary:
          'Start the application, correct web.baseUrl, or add server.command so pickle run starts it.',
      },
    ],
  }
}

/** Lists the first reference to each secret handle in the Specifications. */
export function secretHandleReferences(
  specifications: readonly Specification[],
): SecretHandleReference[] {
  const references = new Map<string, SecretHandleReference>()
  for (const specification of specifications) {
    for (const scenario of specification.scenarios) {
      for (const name of scenario.secretNames ?? []) {
        if (references.has(name)) continue
        const step = scenario.steps.find((candidate) =>
          JSON.stringify(candidate).includes(`<secret:${name}>`),
        )
        references.set(name, {
          name,
          uri: specification.source.uri,
          line: step?.source?.line,
        })
      }
    }
  }
  return [...references.values()]
}

async function loadedSpecifications(
  config: PickleConfig,
  dependencies: SetupCheckDependencies,
): Promise<readonly Specification[]> {
  if (!dependencies.specifications) return []
  try {
    return await dependencies.specifications(config)
  } catch {
    // Invalid Specifications are reported by the project file check.
    return []
  }
}

async function missingSecretHandles(
  config: PickleConfig,
  references: readonly SecretHandleReference[],
  dependencies: SetupCheckDependencies,
): Promise<SecretHandleReference[]> {
  const credentials = config.secrets
    ? await dependencies.credentials()
    : noStoredCredentials
  const missing: SecretHandleReference[] = []
  for (const reference of references) {
    const keychain = config.secrets?.[reference.name]?.keychain
    const present =
      Boolean(process.env[reference.name]?.trim()) ||
      (keychain !== undefined && (await credentials.has(keychain)))
    if (!present) missing.push(reference)
  }
  return missing
}

/** Reports referenced secret handles without a value, by name and file only. */
async function secretHandleDiagnostics(
  config: PickleConfig,
  dependencies: SetupCheckDependencies,
): Promise<ProfileEnvironmentDiagnostic[]> {
  const references = secretHandleReferences(
    await loadedSpecifications(config, dependencies),
  )
  if (references.length === 0) return []
  const missing = await missingSecretHandles(config, references, dependencies)
  const profileIds = webProfileOptions(config).map(({ id }) => id)
  const [first, ...rest] = missing.map((reference) => ({
    summary: missingSecretHandleMessage(reference),
  }))
  const diagnostic: ProfileEnvironmentDiagnostic['diagnostic'] = first
    ? {
        id: 'web.secret-handles',
        kind: 'blocked',
        message: `Secret handles without a value: ${missing.map(({ name }) => `<secret:${name}>`).join(', ')}`,
        remediation: [first, ...rest],
      }
    : {
        id: 'web.secret-handles',
        kind: 'ready',
        message: 'Every referenced secret handle has a value.',
      }
  return [{ profileIds, diagnostic }]
}

/** Checks the setup a first web run needs beyond the local environment. */
export async function diagnoseProjectSetup(
  config: PickleConfig,
  dependencies: SetupCheckDependencies = defaultSetupCheckDependencies,
): Promise<ProfileEnvironmentDiagnostic[]> {
  const [credentials, applications, secretHandles] = await Promise.all([
    diagnoseModelCredentials(config, dependencies),
    applicationDiagnostics(config, dependencies),
    secretHandleDiagnostics(config, dependencies),
  ])
  return [...credentials, ...applications, ...secretHandles]
}

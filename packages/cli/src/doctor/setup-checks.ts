import type { CredentialStore } from '@pickle-spec/studio'
import { type PickleConfig, webProfileOptions } from '../configuration/config'
import {
  missingModelCredentialMessage,
  missingModelCredentials,
} from '../configuration/secrets'
import type { ProfileEnvironmentDiagnostic } from './project-environment'

const applicationProbeTimeoutMs = 3000

export interface SetupCheckDependencies {
  credentials(): Promise<Pick<CredentialStore, 'has'>>
  /** Resolves when the URL answers with any HTTP response. */
  reachable(url: string): Promise<boolean>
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

export const defaultSetupCheckDependencies: SetupCheckDependencies = {
  credentials: projectCredentials,
  reachable: applicationReachable,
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

/** Checks the setup a first web run needs beyond the local environment. */
export async function diagnoseProjectSetup(
  config: PickleConfig,
  dependencies: SetupCheckDependencies = defaultSetupCheckDependencies,
): Promise<ProfileEnvironmentDiagnostic[]> {
  const [credentials, applications] = await Promise.all([
    diagnoseModelCredentials(config, dependencies),
    applicationDiagnostics(config, dependencies),
  ])
  return [...credentials, ...applications]
}

import { join } from 'node:path'
import { z } from 'zod'
import { errorMessage } from '../terminal/command-error'

/** The npm package that ships the `pickle` executable. */
export const cliPackageName = '@pickle-spec/cli'
export const defaultRegistryUrl = 'https://registry.npmjs.org'
export const updateCheckTimeoutMs = 3_000
export const upgradeNotesUrl =
  'https://github.com/victor-teles/pickle-spec/blob/main/CHANGELOG.md'

export type RegistryFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>

export type UpdateCheck =
  /** The installed version equals the latest published release. */
  | { kind: 'current'; installed: string; latest: string }
  /** A newer release is published. */
  | { kind: 'outdated'; installed: string; latest: string }
  /** The installed version is ahead of the latest release, such as a prerelease. */
  | { kind: 'ahead'; installed: string; latest: string }
  /** The check could not run; `reason` says why. Never a doctor failure. */
  | { kind: 'unavailable'; installed: string; reason: string }

export interface UpdateCheckInput {
  installed: string
  fetch: RegistryFetch
  /** `npm_config_registry` or `NPM_CONFIG_REGISTRY`, when set. */
  registry?: string
  timeoutMs?: number
}

/** The abbreviated npm packument; only the `latest` dist-tag is read. */
const packumentSchema = z.object({
  'dist-tags': z.object({ latest: z.string() }),
})

// https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string
const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/

/** Reads the registry override that npm, Bun, and pnpm honor. */
export function configuredRegistry(
  env: Record<string, string | undefined>,
): string | undefined {
  const value = env.npm_config_registry || env.NPM_CONFIG_REGISTRY
  return value?.trim() || undefined
}

/**
 * The registry base URL without user information, so the check never sends
 * or prints credentials embedded in a configured registry URL.
 */
export function registryBaseUrl(registry: string | undefined): URL {
  const url = new URL(registry ?? defaultRegistryUrl)
  url.username = ''
  url.password = ''
  url.search = ''
  url.hash = ''
  if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`
  return url
}

function packumentUrl(base: URL): string {
  return new URL(cliPackageName.replace('/', '%2f'), base).href
}

function failureReason(cause: unknown, timeoutMs: number): string {
  if (cause instanceof DOMException && cause.name === 'TimeoutError') {
    return `the registry did not answer within ${timeoutMs / 1000} s`
  }
  return `the registry request failed: ${errorMessage(cause)}`
}

type RegistryAnswer = { latest: string } | { reason: string }

/** A timeout while reading the body propagates to the caller's catch. */
async function latestVersion(response: Response): Promise<RegistryAnswer> {
  if (!response.ok) {
    return { reason: `the registry answered HTTP ${response.status}` }
  }
  let body: unknown
  try {
    body = await response.json()
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      return { reason: 'the registry response is not JSON' }
    }
    throw cause
  }
  const parsed = packumentSchema.safeParse(body)
  if (!parsed.success || !semverPattern.test(parsed.data['dist-tags'].latest)) {
    return { reason: 'the registry response has no valid latest version' }
  }
  return { latest: parsed.data['dist-tags'].latest }
}

/**
 * Compares the installed CLI with the `latest` dist-tag on the npm registry.
 * It makes one GET request with no retries and no identifying headers, and
 * resolves to `unavailable` instead of throwing on any failure.
 */
export async function checkForUpdate(
  input: UpdateCheckInput,
): Promise<UpdateCheck> {
  const { installed } = input
  const timeoutMs = input.timeoutMs ?? updateCheckTimeoutMs
  if (!semverPattern.test(installed)) {
    return {
      kind: 'unavailable',
      installed,
      reason: `the installed version "${installed}" is not a release version`,
    }
  }
  let base: URL
  try {
    base = registryBaseUrl(input.registry)
  } catch {
    return {
      kind: 'unavailable',
      installed,
      reason: 'the configured npm registry is not a valid URL',
    }
  }
  let result: RegistryAnswer
  try {
    const response = await input.fetch(packumentUrl(base), {
      headers: { Accept: 'application/vnd.npm.install-v1+json' },
      signal: AbortSignal.timeout(timeoutMs),
    })
    result = await latestVersion(response)
  } catch (cause) {
    result = { reason: failureReason(cause, timeoutMs) }
  }
  if ('reason' in result) {
    return {
      kind: 'unavailable',
      installed,
      reason: `${result.reason} (${base.host})`,
    }
  }
  const order = Bun.semver.order(installed, result.latest)
  if (order < 0) return { kind: 'outdated', installed, latest: result.latest }
  if (order > 0) return { kind: 'ahead', installed, latest: result.latest }
  return { kind: 'current', installed, latest: result.latest }
}

/** How the CLI package is declared or installed. */
export type InstallScope = 'dev' | 'prod' | 'global'

const installCommands = {
  bun: {
    dev: ['bun', 'add', '--dev'],
    prod: ['bun', 'add'],
    global: ['bun', 'add', '--global'],
  },
  pnpm: {
    dev: ['pnpm', 'add', '--save-dev'],
    prod: ['pnpm', 'add'],
    global: ['pnpm', 'add', '--global'],
  },
  yarn: {
    dev: ['yarn', 'add', '--dev'],
    prod: ['yarn', 'add'],
    global: ['yarn', 'global', 'add'],
  },
  npm: {
    dev: ['npm', 'install', '--save-dev'],
    prod: ['npm', 'install'],
    global: ['npm', 'install', '--global'],
  },
} as const satisfies Record<string, Record<InstallScope, readonly string[]>>
export type PackageManager = keyof typeof installCommands

const lockfiles = [
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
] as const satisfies readonly (readonly [string, PackageManager])[]

/** The package manager whose lockfile is in `directory`, if any. */
export async function lockfilePackageManager(
  directory: string,
): Promise<PackageManager | undefined> {
  for (const [lockfile, packageManager] of lockfiles) {
    if (await Bun.file(join(directory, lockfile)).exists()) {
      return packageManager
    }
  }
  return undefined
}

/** Picks the package manager from the project's lockfile; npm otherwise. */
export async function detectPackageManager(
  cwd: string,
): Promise<PackageManager> {
  return (await lockfilePackageManager(cwd)) ?? 'npm'
}

/** The arguments that install `version` of the CLI in `scope`. */
export function installArguments(
  packageManager: PackageManager,
  scope: InstallScope,
  version: string,
): string[] {
  return [
    ...installCommands[packageManager][scope],
    `${cliPackageName}@${version}`,
  ]
}

/** The command that installs `version` of the CLI as a dev dependency. */
export function upgradeCommand(
  packageManager: PackageManager,
  version: string,
): string {
  return installArguments(packageManager, 'dev', version).join(' ')
}

import { realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  optionalPositiveInteger,
  optionalString,
  configurationParser,
  strictObject,
} from '@pickle-spec/configuration'
import type { MobileAdapterOptions } from '@pickle-spec/mobile'
import {
  type ArtifactCapturePolicy,
  type EvidencePersistencePolicy,
  type ExecutionSettings,
  type ExecutionTargetProfile,
  executionSettingsSchema,
  type RunConfiguration,
} from '@pickle-spec/runner'
import {
  type SelectionOptions,
  selectionOptionsSchema,
  sessionNamePattern,
} from '@pickle-spec/spec'
import {
  type WebAdapterOptions,
  webAdapterOptionsSchema,
} from '@pickle-spec/web'
import { z } from 'zod'
import { type ConfigValue, configChanges } from './config-changes'
import { applyConfigSourceEdits } from './config-source-edit'
import {
  hooksSchema,
  type ProjectHooks,
  type ServiceConfig,
  servicesSchema,
} from './services-config'

/** Configuration file names Pickle Spec looks for, in order. */
export const configFileNames = [
  'pickle.config.ts',
  'pickle.config.mts',
  'pickle.config.js',
  'pickle.config.mjs',
] as const
/** The configuration file Pickle Spec creates when a project has none. */
export const defaultConfigFile = 'pickle.config.ts'
const configFileExtensions = ['.ts', '.mts', '.js', '.mjs']
const unsupportedConfigFiles = ['pickle.config.jsonc', 'pickle.config.json']
export const defaultExtensionsFile = 'pickle.extensions.ts'
export const defaultSpecificationGlob = 'features/**/*.feature'

export interface ServerConfig {
  command?: string
  url?: string
  port?: number
  startupTimeoutMs?: number
  pollIntervalMs?: number
  readinessPath?: string
  reuseExisting?: boolean
  output?: {
    stdout?: boolean
    stderr?: boolean
  }
}

export interface ProjectExecutionTargetProfile {
  adapter: string
  capabilities?: readonly string[]
  applicationOutput?: {
    stdout?: boolean
    stderr?: boolean
  }
  evidence?: ProjectEvidence
  web?: WebAdapterOptions
  mobile?: MobileAdapterOptions
}

export interface ProjectRetention {
  days?: number
  maxBytes?: number
}

export interface ProjectCache {
  maxBytes?: number
}

export interface ProjectArtifacts {
  capture?: ArtifactCapturePolicy
}

export interface ProjectEvidence {
  persistence?: EvidencePersistencePolicy
}

export interface ProjectSecretRef {
  keychain: string
}

/** Per-session settings keyed by the name in `@pickle:setup:<name>`. */
export interface ProjectSessionSettings {
  /** Minutes before captured session state expires and setup runs again. */
  maxAgeMinutes?: number
}

export const maxSessionAgeMinutes = 1440

export const projectIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/

export interface PickleConfig {
  schemaVersion: 1
  /**
   * Stable identity of this application's Execution cache. Checkouts and CI
   * runs with the same id share entries; without one they stay per checkout.
   */
  projectId?: string
  language?: string
  specifications?: string | string[]
  suites?: Record<string, SelectionOptions>
  executionTargetProfiles?: Record<string, ProjectExecutionTargetProfile>
  /** Legacy schema-version 1 input. New configuration uses executionTargetProfiles. */
  executionTargetProfile?: ExecutionTargetProfile
  applicationRevision?: string
  selection?: SelectionOptions
  execution?: ExecutionSettings
  concurrency?: number
  server?: ServerConfig
  /** Supporting processes started in order before the server. */
  services?: Record<string, ServiceConfig>
  /** Shell commands run around Features and Scenarios. */
  hooks?: ProjectHooks
  retention?: ProjectRetention
  cache?: ProjectCache
  evidence?: ProjectEvidence
  artifacts?: ProjectArtifacts
  links?: Record<string, string>
  secrets?: Record<string, ProjectSecretRef>
  sessions?: Record<string, ProjectSessionSettings>
}

function toExecutionTargetProfile(
  id: string,
  profile: {
    adapter?: string
    capabilities?: readonly string[]
  },
): ExecutionTargetProfile {
  return {
    id,
    adapter: profile.adapter,
    capabilities: profile.capabilities,
  }
}

function selectedExecutionTargetProfiles(
  config: PickleConfig,
  profileIds?: readonly string[],
): ExecutionTargetProfile[] {
  if (config.executionTargetProfiles) {
    const profiles = config.executionTargetProfiles
    const ids = profileIds?.length ? profileIds : Object.keys(profiles)
    return ids.map((id) => {
      const profile = profiles[id]
      if (!profile) {
        throw new Error(
          `Unknown execution target profile "${id}". Available profiles: ${Object.keys(profiles).join(', ')}.`,
        )
      }
      return toExecutionTargetProfile(id, profile)
    })
  }
  if (profileIds?.length) {
    throw new Error(
      `Unknown execution target profile "${profileIds[0]}". Define executionTargetProfiles in the configuration first.`,
    )
  }
  return [
    toExecutionTargetProfile(
      config.executionTargetProfile?.id ?? 'custom',
      config.executionTargetProfile ?? {},
    ),
  ]
}

export function hasBuiltInExecutionTarget(
  config: PickleConfig,
  profileId?: string,
): boolean {
  if (!profileId) {
    return Object.keys(config.executionTargetProfiles ?? {}).some((id) =>
      hasBuiltInExecutionTarget(config, id),
    )
  }
  const profile = config.executionTargetProfiles?.[profileId]
  if (!profile) return false
  if (profile.adapter === 'mobile') return Boolean(profile.mobile)
  if (profile.adapter === 'web') return Boolean(profile.web)
  return false
}

/** Web options for every configured web execution target profile. */
export function webProfileOptions(
  config: PickleConfig,
): { id: string; web: WebAdapterOptions }[] {
  return Object.entries(config.executionTargetProfiles ?? {}).flatMap(
    ([id, profile]) =>
      profile.adapter === 'web' && profile.web
        ? [{ id, web: profile.web }]
        : [],
  )
}

export function runConfigurationFrom(
  config: PickleConfig,
  profileIds?: readonly string[],
): RunConfiguration {
  const executionTargetProfiles = selectedExecutionTargetProfiles(
    config,
    profileIds,
  )
  return {
    schemaVersion: config.schemaVersion,
    executionTargetProfile: executionTargetProfiles[0],
    executionTargetProfiles,
    concurrency: config.concurrency,
    execution: config.execution,
    applicationRevision: config.applicationRevision,
  }
}

function nonemptyTrimmedString(field: string) {
  return z
    .string({ error: `${field} must not be empty` })
    .transform((value) => value.trim())
    .refine((value) => value.length > 0, {
      error: `${field} must not be empty`,
    })
}

function optionalNonemptyTrimmedString(field: string) {
  return nonemptyTrimmedString(field).optional()
}

function nonemptyKey(field: string) {
  return z.string().refine((value) => value.trim().length > 0, {
    error: `${field} keys must not be empty`,
  })
}

const nonemptyPath = z.string().refine((value) => value.trim().length > 0, {
  error: 'specifications paths must not be empty',
})

const projectProfileSchema = strictObject('executionTargetProfiles', {
  adapter: z
    .string({ error: 'executionTargetProfiles adapter must not be empty' })
    .refine((value) => value.trim().length > 0, {
      error: 'executionTargetProfiles adapter must not be empty',
    }),
  capabilities: z
    .array(
      z.string().refine((item) => item.trim().length > 0, {
        error: 'capabilities must not contain an empty capability',
      }),
    )
    .min(1, { error: 'capabilities must contain at least one capability' })
    .optional(),
  applicationOutput: strictObject('executionTargetProfiles.applicationOutput', {
    stdout: z
      .boolean({
        error:
          'executionTargetProfiles.applicationOutput.stdout must be a boolean',
      })
      .optional(),
    stderr: z
      .boolean({
        error:
          'executionTargetProfiles.applicationOutput.stderr must be a boolean',
      })
      .optional(),
  }).optional(),
  evidence: strictObject('executionTargetProfiles.evidence', {
    persistence: z
      .enum(['off', 'on-failure', 'always'], {
        error:
          'executionTargetProfiles.evidence.persistence must be off, on-failure, or always',
      })
      .optional(),
  }).optional(),
  web: webAdapterOptionsSchema.optional(),
  mobile: strictObject('executionTargetProfiles.mobile', {
    executionTarget: z
      .enum(['android-emulator', 'ios-simulator'])
      .default('android-emulator'),
    application: strictObject('executionTargetProfiles.mobile.application', {
      id: nonemptyTrimmedString(
        'executionTargetProfiles.mobile.application.id',
      ),
      binaryPath: optionalNonemptyTrimmedString(
        'executionTargetProfiles.mobile.application.binaryPath',
      ),
    }),
    targetId: optionalNonemptyTrimmedString(
      'executionTargetProfiles.mobile.targetId',
    ),
    artifactDirectory: optionalNonemptyTrimmedString(
      'executionTargetProfiles.mobile.artifactDirectory',
    ),
    artifacts: z
      .array(z.enum(['screenshot', 'trace', 'recording', 'device-log']))
      .min(1, {
        error:
          'executionTargetProfiles.mobile.artifacts must contain at least one artifact kind',
      })
      .optional(),
    redactions: z
      .array(
        strictObject('executionTargetProfiles.mobile.redactions', {
          match: z.string().min(1, {
            error:
              'executionTargetProfiles.mobile.redactions.match must not be empty',
          }),
          replacement: optionalString(
            'executionTargetProfiles.mobile.redactions.replacement',
          ),
        }),
      )
      .optional(),
    nodePath: optionalNonemptyTrimmedString(
      'executionTargetProfiles.mobile.nodePath',
    ),
  }).optional(),
}).superRefine((profile, context) => {
  if (profile.adapter === 'mobile' && !profile.mobile) {
    context.addIssue({
      code: 'custom',
      message:
        'executionTargetProfiles.mobile is required when adapter is "mobile"',
    })
  }
  if (
    profile.mobile?.executionTarget === 'ios-simulator' ||
    profile.mobile?.executionTarget === 'android-emulator'
  ) {
    return
  }
  if (profile.mobile) {
    context.addIssue({
      code: 'custom',
      message:
        'executionTargetProfiles.mobile.executionTarget is required for mobile profiles',
    })
  }
})

const pickleConfigSchema = strictObject('configuration', {
  schemaVersion: z
    .number()
    .superRefine((value, context) => {
      if (value === 1) return
      context.addIssue({
        code: 'custom',
        message: `Unsupported configuration schemaVersion: ${String(value)}`,
      })
    })
    .transform(() => 1 as const),
  projectId: z
    .string({ error: 'projectId must be a string' })
    .regex(projectIdPattern, {
      error:
        'projectId must be 3 to 128 letters, digits, dots, underscores, or hyphens, starting with a letter or digit',
    })
    .optional(),
  language: optionalString('language'),
  specifications: z
    .union([
      nonemptyPath,
      z
        .array(nonemptyPath, {
          error: 'specifications must be a string or an array of strings',
        })
        .min(1, { error: 'specifications must contain at least one path' }),
    ])
    .optional(),
  suites: z
    .record(nonemptyKey('suites'), selectionOptionsSchema)
    .superRefine((suites, context) => {
      for (const [name, query] of Object.entries(suites)) {
        if (!query.shard) continue
        context.addIssue({
          code: 'custom',
          message: `suites.${name}.shard is not supported`,
        })
      }
    })
    .optional(),
  executionTargetProfiles: z
    .record(nonemptyKey('executionTargetProfiles'), projectProfileSchema)
    .refine((profiles) => Object.keys(profiles).length > 0, {
      error:
        'executionTargetProfiles must contain at least one execution target profile',
    })
    .optional(),
  executionTargetProfile: z
    .object({
      id: z.string(),
      adapter: z.string().optional(),
      capabilities: z.array(z.string()).optional(),
    })
    .optional(),
  applicationRevision: z
    .string()
    .refine((value) => value.trim().length > 0, {
      error: 'applicationRevision must not be empty',
    })
    .optional(),
  web: webAdapterOptionsSchema.optional(),
  selection: selectionOptionsSchema.optional(),
  execution: executionSettingsSchema.optional(),
  concurrency: optionalPositiveInteger('concurrency'),
  server: strictObject('server', {
    command: optionalString('server.command'),
    url: optionalString('server.url'),
    port: optionalPositiveInteger('server.port'),
    startupTimeoutMs: optionalPositiveInteger('server.startupTimeoutMs'),
    pollIntervalMs: optionalPositiveInteger('server.pollIntervalMs'),
    readinessPath: optionalString('server.readinessPath'),
    reuseExisting: z
      .boolean({ error: 'server.reuseExisting must be a boolean' })
      .optional(),
    output: strictObject('server.output', {
      stdout: z
        .boolean({ error: 'server.output.stdout must be a boolean' })
        .optional(),
      stderr: z
        .boolean({ error: 'server.output.stderr must be a boolean' })
        .optional(),
    }).optional(),
  })
    .superRefine((server, context) => {
      if (server.command && !server.url && !server.port) {
        context.addIssue({
          code: 'custom',
          message: 'server.command requires server.url or server.port',
        })
      }
      if (server.url !== undefined) {
        if (!URL.canParse(server.url)) {
          context.addIssue({
            code: 'custom',
            message: 'server.url must be a valid URL',
          })
        }
      }
      if (server.port !== undefined && server.port > 65_535) {
        context.addIssue({
          code: 'custom',
          message: 'server.port must be less than or equal to 65535',
        })
      }
    })
    .optional(),
  services: servicesSchema,
  hooks: hooksSchema,
  retention: strictObject('retention', {
    days: optionalPositiveInteger('retention.days'),
    maxBytes: optionalPositiveInteger('retention.maxBytes'),
  }).optional(),
  cache: strictObject('cache', {
    maxBytes: optionalPositiveInteger('cache.maxBytes'),
  }).optional(),
  evidence: strictObject('evidence', {
    persistence: z
      .enum(['off', 'on-failure', 'always'], {
        error: 'evidence.persistence must be off, on-failure, or always',
      })
      .optional(),
  }).optional(),
  artifacts: strictObject('artifacts', {
    capture: z
      .enum(['off', 'on-failure', 'always'], {
        error: 'artifacts.capture must be off, on-failure, or always',
      })
      .optional(),
  }).optional(),
  links: z
    .record(
      nonemptyKey('links'),
      z
        .string({ error: 'links templates must be a string' })
        .refine((value) => value.includes('{id}'), {
          error: 'links templates must include {id}',
        }),
    )
    .optional(),
  secrets: z
    .record(
      nonemptyKey('secrets'),
      strictObject('secrets', {
        keychain: z
          .string({ error: 'secrets.keychain must not be empty' })
          .refine((value) => value.trim().length > 0, {
            error: 'secrets.keychain must not be empty',
          }),
      }),
    )
    .optional(),
  sessions: z
    .record(
      z.string(),
      strictObject('sessions', {
        maxAgeMinutes: optionalPositiveInteger('sessions.maxAgeMinutes').refine(
          (value) => value === undefined || value <= maxSessionAgeMinutes,
          {
            error: `sessions.maxAgeMinutes must be less than or equal to ${maxSessionAgeMinutes}`,
          },
        ),
      }),
    )
    .superRefine((sessions, context) => {
      for (const name of Object.keys(sessions)) {
        if (sessionNamePattern.test(name)) continue
        context.addIssue({
          code: 'custom',
          message: `sessions key "${name}" must be a session name made of letters, digits, _ or -`,
        })
      }
    })
    .optional(),
})

const validateConfigInput = configurationParser(
  pickleConfigSchema,
  'Invalid configuration',
)

type PickleConfigInput = ReturnType<typeof validateConfigInput>

/**
 * Moves the legacy top-level `web` block into execution target profiles, the
 * single configuration shape the rest of Pickle Spec reads.
 */
export function normalizeWebConfiguration(
  input: PickleConfigInput,
): PickleConfig {
  const { web, ...config } = input
  if (!web) return config
  if (config.executionTargetProfiles) {
    return {
      ...config,
      executionTargetProfiles: Object.fromEntries(
        Object.entries(config.executionTargetProfiles).map(([id, profile]) => [
          id,
          profile.adapter === 'web' && !profile.web
            ? { ...profile, web }
            : profile,
        ]),
      ),
    }
  }
  const { executionTargetProfile: legacyProfile, ...rest } = config
  if (legacyProfile?.adapter && legacyProfile.adapter !== 'web') {
    throw new Error(
      `web requires a web execution target profile, but executionTargetProfile "${legacyProfile.id}" uses adapter "${legacyProfile.adapter}". ` +
        'Move the web settings to executionTargetProfiles.<id>.web.',
    )
  }
  const profile: ProjectExecutionTargetProfile = { adapter: 'web', web }
  if (legacyProfile?.capabilities) {
    profile.capabilities = legacyProfile.capabilities
  }
  return {
    ...rest,
    executionTargetProfiles: { [legacyProfile?.id ?? 'web']: profile },
  }
}

/**
 * Gives a typed configuration in `pickle.config.js` or `.mjs`. In TypeScript,
 * `export default { ... } satisfies PickleConfig` does the same without a
 * runtime import.
 */
export function defineConfig(config: PickleConfig): PickleConfig {
  return config
}

function unsupportedConfigError(file: string): Error {
  return new Error(
    `${file} is no longer supported. Pickle Spec reads pickle.config.ts, .mts, .js, or .mjs. ` +
      'Rename the file to pickle.config.ts and put export default before its object, then run pickle check.',
  )
}

function assertConfigFileType(selectedPath: string): void {
  if (selectedPath.endsWith('.jsonc') || selectedPath.endsWith('.json')) {
    throw unsupportedConfigError(selectedPath)
  }
  if (
    !configFileExtensions.some((extension) => selectedPath.endsWith(extension))
  ) {
    throw new Error(
      `Configuration ${selectedPath} must be a .ts, .mts, .js, or .mjs file`,
    )
  }
}

async function firstExistingFile(
  root: string,
  names: readonly string[],
): Promise<string | undefined> {
  for (const name of names) {
    if (await Bun.file(join(root, name)).exists()) return name
  }
  return undefined
}

/**
 * The configuration file for a project, relative to `root`: `configPath` when
 * given, else the first of {@link configFileNames} that exists, else
 * {@link defaultConfigFile}.
 */
export async function resolveConfigFile(
  root: string,
  configPath?: string,
): Promise<string> {
  return (
    configPath ??
    (await firstExistingFile(root, configFileNames)) ??
    defaultConfigFile
  )
}

const configModuleSchema = z.object({ default: z.unknown() })

/**
 * Runs a configuration module and returns its default export as plain data.
 * The module cache entry is dropped first, so a changed file is read again.
 */
async function evaluateConfigFile(absolutePath: string): Promise<ConfigValue> {
  const path = await realpath(absolutePath)
  delete require.cache[path]
  const { default: exported } = configModuleSchema.parse(await import(path))
  if (exported === undefined) {
    throw new Error('the file has no default export')
  }
  return z.json().parse(JSON.parse(JSON.stringify(exported)))
}

/**
 * Throws when a project still has only a `pickle.config.jsonc` (or `.json`),
 * so no command quietly runs without its settings or writes a second file.
 */
export async function assertNoUnsupportedConfigFile(
  root: string,
): Promise<void> {
  if (await firstExistingFile(root, configFileNames)) return
  const unsupported = await firstExistingFile(root, unsupportedConfigFiles)
  if (unsupported) throw unsupportedConfigError(unsupported)
}

export async function loadConfig(
  configPath?: string,
  root = process.cwd(),
): Promise<PickleConfig> {
  const selectedPath =
    configPath ?? (await firstExistingFile(root, configFileNames))
  if (!selectedPath) {
    await assertNoUnsupportedConfigFile(root)
    return { schemaVersion: 1 }
  }
  assertConfigFileType(selectedPath)
  const absolutePath = resolve(root, selectedPath)
  if (!(await Bun.file(absolutePath).exists())) {
    throw new Error(`Configuration file not found: ${selectedPath}`)
  }

  try {
    return normalizeWebConfiguration(
      validateConfigInput(await evaluateConfigFile(absolutePath)),
    )
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Invalid configuration ${selectedPath}: ${reason}. Correct the value and run pickle check again.`,
      { cause: error },
    )
  }
}

/** Whether a configuration file still declares the legacy top-level `web` block. */
export async function usesLegacyWebConfiguration(
  absolutePath: string,
): Promise<boolean> {
  const source = z
    .record(z.string(), z.json())
    .safeParse(await evaluateConfigFile(absolutePath))
  return source.success && Object.hasOwn(source.data, 'web')
}

function emptyConfigSource(selectedPath: string): string {
  if (selectedPath.endsWith('.ts') || selectedPath.endsWith('.mts')) {
    return "import type { PickleConfig } from '@pickle-spec/cli'\n\nexport default {\n  schemaVersion: 1,\n} satisfies PickleConfig\n"
  }
  return "/** @type {import('@pickle-spec/cli').PickleConfig} */\nexport default {\n  schemaVersion: 1,\n}\n"
}

/** Identifies one version of the configuration file text. */
export function configRevision(source: string): string {
  return new Bun.CryptoHasher('sha256').update(source).digest('hex')
}

async function configFilePath(configPath: string | undefined, root: string) {
  const selectedPath = await resolveConfigFile(root, configPath)
  assertConfigFileType(selectedPath)
  return { selectedPath, absolutePath: resolve(root, selectedPath) }
}

/** The configuration file text, or an empty string when it does not exist. */
export async function readConfigSource(
  configPath: string | undefined,
  root = process.cwd(),
): Promise<string> {
  const file = Bun.file((await configFilePath(configPath, root)).absolutePath)
  return (await file.exists()) ? file.text() : ''
}

function jsonValue(config: PickleConfig): ConfigValue {
  return z.json().parse(JSON.parse(JSON.stringify(config)))
}

export class ConfigRevisionConflictError extends Error {
  constructor(selectedPath: string) {
    super(`${selectedPath} changed on disk after it was read`)
    this.name = 'ConfigRevisionConflictError'
  }
}

/**
 * Writes `next` into the configuration file by editing only the properties
 * that differ from `current`. The written file is run again to confirm it
 * yields `next`; when it does not, the previous text is restored.
 */
async function writeConfigChanges(input: {
  selectedPath: string
  absolutePath: string
  existing: string
  current: ConfigValue
  next: PickleConfig
}): Promise<void> {
  const source = input.existing || emptyConfigSource(input.selectedPath)
  const text = applyConfigSourceEdits(
    source,
    configChanges(input.current, jsonValue(input.next)),
    input.selectedPath,
  )
  if (text === input.existing) return
  await Bun.write(input.absolutePath, text)
  const notWritten = new Error(
    `Pickle Spec could not update ${input.selectedPath} without changing other settings. No changes were written.`,
  )
  try {
    const written = normalizeWebConfiguration(
      validateConfigInput(await evaluateConfigFile(input.absolutePath)),
    )
    if (configChanges(jsonValue(written), jsonValue(input.next)).length > 0) {
      throw notWritten
    }
  } catch (error) {
    if (input.existing) await Bun.write(input.absolutePath, input.existing)
    else await Bun.file(input.absolutePath).delete()
    throw error === notWritten
      ? error
      : new Error(notWritten.message, { cause: error })
  }
}

/**
 * Moves a legacy top-level `web` block into `executionTargetProfiles` in the
 * configuration file. Other settings and comments stay as written.
 */
export async function migrateLegacyWebConfiguration(
  configPath: string | undefined,
  root = process.cwd(),
): Promise<void> {
  const { selectedPath, absolutePath } = await configFilePath(configPath, root)
  const raw = await evaluateConfigFile(absolutePath)
  await writeConfigChanges({
    selectedPath,
    absolutePath,
    existing: await Bun.file(absolutePath).text(),
    current: raw,
    next: normalizeWebConfiguration(validateConfigInput(raw)),
  })
}

export interface UpdateConfigFileInput {
  configPath?: string
  root?: string
  /** Rejects the write when the file no longer has this revision. */
  expectedRevision?: string
  update(config: PickleConfig): PickleConfig
}

/**
 * Writes configuration changes into the existing file text. Only changed values
 * are rewritten, so comments, formatting, and untouched settings stay as written.
 */
export async function updateConfigFile(
  input: UpdateConfigFileInput,
): Promise<void> {
  const root = input.root ?? process.cwd()
  const { selectedPath, absolutePath } = await configFilePath(
    input.configPath,
    root,
  )
  const existing = await readConfigSource(input.configPath, root)
  if (
    input.expectedRevision !== undefined &&
    configRevision(existing) !== input.expectedRevision
  ) {
    throw new ConfigRevisionConflictError(selectedPath)
  }
  if (!existing && input.configPath === undefined) {
    await assertNoUnsupportedConfigFile(root)
  }
  const raw = z
    .record(z.string(), z.json())
    .parse(
      existing ? await evaluateConfigFile(absolutePath) : { schemaVersion: 1 },
    )
  if (Object.hasOwn(raw, 'web')) {
    throw new Error(
      `${selectedPath} uses the legacy top-level "web" block. Run pickle migrate to move it to executionTargetProfiles.<id>.web, then save again.`,
    )
  }
  const current = normalizeWebConfiguration(validateConfigInput(raw))
  const next = normalizeWebConfiguration(
    validateConfigInput(input.update(current)),
  )
  await writeConfigChanges({
    selectedPath,
    absolutePath,
    existing,
    current: jsonValue(current),
    next,
  })
}

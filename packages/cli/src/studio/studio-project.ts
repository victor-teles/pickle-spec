import { basename } from 'node:path'
import type {
  ExecutionTargetAdapter,
  ExecutionTargetProfile,
} from '@pickle-spec/runner'
import { validateTargetSelection } from '@pickle-spec/runner'
import {
  authorTags,
  parseExternalLinks,
  type SelectionOptions,
  type Specification,
  selectScenarios,
  withRequiredSetups,
} from '@pickle-spec/spec'
import {
  type CredentialStore,
  type StudioConfigPatch,
  StudioConfigConflictError,
  type StudioCredential,
  type StudioCredentialCheck,
  type StudioServerSettings,
  type StudioWebProfile,
  type StudioProfile,
  type StudioProject,
  type StudioRunReadiness,
  type StudioRunReadinessCheck,
  type StudioRunReadinessCheckId,
  type StudioRunRequest,
  type StudioSpecification,
  type StudioSuite,
} from '@pickle-spec/studio'
import {
  type BrowserOptions,
  browserModelApiKeyEnvNames,
  browserModelLabel,
  checkModelAccess,
  type ModelCheckResult,
  modelApiKeyProviders,
} from '@pickle-spec/web'
import {
  ConfigRevisionConflictError,
  configRevision,
  defaultSpecificationGlob,
  loadConfig,
  type PickleConfig,
  type ProjectExecutionTargetProfile,
  readConfigSource,
  runConfigurationFrom,
  type ServerConfig,
  updateConfigFile,
  webProfileOptions,
} from '../configuration/config'
import { projectSessionErrors } from '../configuration/project-sessions'
import {
  type MissingModelCredential,
  missingModelCredentials,
  projectSecretHandleNames,
} from '../configuration/secrets'
import type { ProjectEnvironmentReport } from '../doctor/project-environment'
import { diagnoseModelAccess } from '../doctor/model-check'
import {
  loadProjectSpecifications,
  scenarioSelectionId,
} from '../run/execute-run'

export interface StudioProjectContext {
  root: string
  configPath?: string
  credentials: CredentialStore
}

export function studioRunSelection(
  request: StudioRunRequest | undefined,
): SelectionOptions | undefined {
  if (!request?.paths?.length && !request?.scenarioName) return undefined
  const selection: SelectionOptions = {}
  if (request.paths?.length) {
    selection.paths = [...request.paths]
  }
  if (request.scenarioName) {
    selection.scenarioName = request.scenarioName
  }
  return selection
}

async function studioCatalog(
  context: StudioProjectContext,
  config: PickleConfig,
  specifications: readonly Specification[],
  namespaces: readonly string[],
): Promise<StudioSpecification[]> {
  return Promise.all(
    specifications.map(async (specification) => {
      const specReady = await studioRunReadiness(
        context,
        { paths: [specification.source.uri] },
        config,
        specifications,
      )
      const scenarios = await Promise.all(
        specification.scenarios.map(async (scenario) => {
          const scenarioId = scenarioSelectionId({ specification, scenario })
          const scenarioReady = await studioRunReadiness(
            context,
            {
              paths: [specification.source.uri],
              scenarioId,
            },
            config,
            specifications,
          )
          return {
            id: scenarioId,
            name: scenario.name,
            canRun: scenarioReady.ready,
            readiness: scenarioReady,
          }
        }),
      )
      const item: StudioSpecification = {
        id: specification.id ?? specification.source.uri,
        name: specification.name,
        uri: specification.source.uri,
        tags: authorTags(specification.tags, namespaces),
        links: parseExternalLinks(specification.tags, namespaces),
        canRun: specReady.ready,
        runReasons: specReady.reasons,
        scenarios,
      }
      if (specification.state) item.state = specification.state
      return item
    }),
  )
}

function profileDetails(config: PickleConfig): StudioProfile[] {
  if (config.executionTargetProfiles) {
    return Object.entries(config.executionTargetProfiles).map(profileDetail)
  }
  const profile = config.executionTargetProfile
  const item: StudioProfile = {
    id: profile?.id ?? 'custom',
    adapter: profile?.adapter ?? 'custom',
  }
  if (profile?.capabilities) item.capabilities = [...profile.capabilities]
  return [item]
}

function profileDetail([id, profile]: [
  string,
  ProjectExecutionTargetProfile,
]): StudioProfile {
  const mobile = profile.mobile
    ? {
        ...profile.mobile,
        executionTarget: profile.mobile.executionTarget ?? 'android-emulator',
        application: { ...profile.mobile.application },
        artifacts: profile.mobile.artifacts
          ? [...profile.mobile.artifacts]
          : undefined,
        redactions: profile.mobile.redactions?.map((redaction) => ({
          ...redaction,
        })),
      }
    : undefined
  const details: StudioProfile = {
    id,
    adapter: profile.adapter,
  }
  if (profile.capabilities) {
    details.capabilities = [...profile.capabilities]
  }
  if (mobile) {
    details.mobile = mobile
  }
  return details
}

function suiteDetails(config: PickleConfig): StudioSuite[] {
  return Object.entries(config.suites ?? {}).map(([name, query]) => {
    const suite: StudioSuite = { name }
    if (query.paths) suite.paths = query.paths
    if (query.tagExpression) suite.tagExpression = query.tagExpression
    if (query.states) suite.states = [...query.states]
    if (query.scenarioName) suite.scenarioName = query.scenarioName
    return suite
  })
}

function stubAdapter(profile: ExecutionTargetProfile): ExecutionTargetAdapter {
  const adapter: ExecutionTargetAdapter = {
    async openSession() {
      throw new Error('Studio run validation does not open sessions')
    },
  }
  if (profile.capabilities) {
    adapter.capabilities = [...profile.capabilities]
  }
  if (profile.adapter === 'web') {
    adapter.supportsSessionState = true
    adapter.supportsSecretHandles = true
    adapter.supportsVisualComparison = true
    adapter.supportsApiSteps = true
  }
  return adapter
}

function readinessSelections(
  request: StudioRunRequest | undefined,
  config: PickleConfig,
  specifications: readonly Specification[],
  reasons: string[],
) {
  const suiteSelection = request?.suite
    ? config.suites?.[request.suite]
    : undefined
  if (request?.suite && !suiteSelection) {
    reasons.push(`Unknown test suite "${request.suite}"`)
  }
  const selected = selectScenarios(specifications, {
    ...suiteSelection,
    ...studioRunSelection(request),
  })
  const selections = request?.scenarioId
    ? selected.filter(
        (selection) => scenarioSelectionId(selection) === request.scenarioId,
      )
    : selected
  if (selections.length === 0) {
    reasons.push('No Scenarios match the current selection')
  }
  reasons.push(...projectSessionErrors(specifications, config))
  return withRequiredSetups(selections, specifications)
}

function validateReadinessTargets(
  request: StudioRunRequest | undefined,
  config: PickleConfig,
  selections: ReturnType<typeof selectScenarios>,
  reasons: string[],
): void {
  const runConfiguration = runConfigurationFrom(config, request?.profiles)
  const profiles =
    runConfiguration.executionTargetProfiles ??
    (runConfiguration.executionTargetProfile
      ? [runConfiguration.executionTargetProfile]
      : [])
  if (profiles.length === 0) {
    reasons.push('A test run must select at least one execution target profile')
  }
  validateTargetSelection(
    selections,
    profiles.map((profile) => ({
      executionTargetProfile: profile,
      adapter: stubAdapter(profile),
    })),
  )
}

function studioModelCredentialReason(missing: MissingModelCredential): string {
  const variable = missing.envNames[0]
  if (!variable) {
    return `Model "${missing.modelName}" needs an API key. Set web.browser.modelApiKey or store a credential in Settings.`
  }
  return `Store ${variable} in Settings → Credentials, or set it in .env, before a web test run`
}

async function appendCredentialReadiness(
  context: StudioProjectContext,
  config: PickleConfig,
  reasons: string[],
): Promise<void> {
  const missing = await missingModelCredentials(config, context.credentials)
  reasons.push(...new Set(missing.map(studioModelCredentialReason)))
}

function readinessCheck(
  id: StudioRunReadinessCheckId,
  reasons: readonly string[],
  applicable = true,
): StudioRunReadinessCheck {
  const firstReason = reasons[0]
  if (firstReason) {
    return {
      id,
      status: 'blocked',
      reasons: [firstReason, ...reasons.slice(1)],
    }
  }
  return { id, status: applicable ? 'ready' : 'not-applicable' }
}

export function studioRunReadinessFromChecks(
  checks: readonly StudioRunReadinessCheck[],
): StudioRunReadiness {
  const reasons = checks.flatMap((check) =>
    check.status === 'blocked' ? check.reasons : [],
  )
  return { ready: reasons.length === 0, reasons, checks }
}

function environmentReason(
  diagnostic: Extract<
    ProjectEnvironmentReport['diagnostics'][number]['diagnostic'],
    { kind: 'blocked' }
  >,
): string {
  const remediation = diagnostic.remediation
    .map((item) => item.summary)
    .join(' ')
  return `${diagnostic.message}. ${remediation}`
}

export function studioRunReadinessWithEnvironment(
  readiness: StudioRunReadiness,
  report: ProjectEnvironmentReport,
): StudioRunReadiness {
  const reasons = report.diagnostics.flatMap(({ diagnostic }) =>
    diagnostic.kind === 'blocked' ? [environmentReason(diagnostic)] : [],
  )
  const firstReason = reasons[0]
  const environmentCheck: StudioRunReadinessCheck = firstReason
    ? {
        id: 'environment',
        status: 'blocked',
        reasons: [firstReason, ...reasons.slice(1)],
      }
    : {
        id: 'environment',
        status: report.diagnostics.length > 0 ? 'ready' : 'not-applicable',
      }
  return studioRunReadinessFromChecks([
    ...(readiness.checks ?? []).filter((check) => check.id !== 'environment'),
    environmentCheck,
  ])
}

export async function studioRunReadiness(
  context: StudioProjectContext,
  request: StudioRunRequest | undefined,
  config: PickleConfig,
  specifications: readonly Specification[],
): Promise<StudioRunReadiness> {
  const selectionReasons: string[] = []
  const targetReasons: string[] = []
  const credentialReasons: string[] = []
  let selections: ReturnType<typeof selectScenarios> = []
  try {
    selections = readinessSelections(
      request,
      config,
      specifications,
      selectionReasons,
    )
  } catch (error) {
    selectionReasons.push(
      error instanceof Error ? error.message : String(error),
    )
  }
  try {
    validateReadinessTargets(request, config, selections, targetReasons)
  } catch (error) {
    targetReasons.push(error instanceof Error ? error.message : String(error))
  }
  const usesWeb = profileDetails(config).some(
    (profile) => profile.adapter === 'web',
  )
  try {
    await appendCredentialReadiness(context, config, credentialReasons)
  } catch (error) {
    credentialReasons.push(
      error instanceof Error ? error.message : String(error),
    )
  }
  return studioRunReadinessFromChecks([
    readinessCheck('selection', selectionReasons),
    readinessCheck('execution-target', targetReasons),
    readinessCheck('model-credential', credentialReasons, usesWeb),
    readinessCheck('environment', [], false),
  ])
}

function patchedExecutionTargetProfile(
  profile: NonNullable<StudioConfigPatch['executionTargetProfiles']>[string],
  existing: ProjectExecutionTargetProfile | undefined,
): ProjectExecutionTargetProfile {
  const retainedMobile =
    profile.adapter === 'mobile' && existing?.mobile
      ? { mobile: existing.mobile }
      : {}
  const configuredProfile: ProjectExecutionTargetProfile = {
    adapter: profile.adapter,
    ...retainedMobile,
  }
  if (profile.capabilities) {
    configuredProfile.capabilities = [...profile.capabilities]
  }
  if (existing?.web) {
    configuredProfile.web = existing.web
  }
  if (profile.mobile) {
    configuredProfile.mobile = {
      ...profile.mobile,
      application: { ...profile.mobile.application },
    }
  }
  return configuredProfile
}

function patchExecutionTargetProfiles(
  config: PickleConfig,
  patch: NonNullable<StudioConfigPatch['executionTargetProfiles']>,
): Record<string, ProjectExecutionTargetProfile> {
  const existing = config.executionTargetProfiles ?? {}
  return Object.fromEntries(
    Object.entries(patch).map(([id, profile]) => [
      id,
      patchedExecutionTargetProfile(profile, existing[id]),
    ]),
  )
}

export async function loadStudioProject(
  context: StudioProjectContext,
): Promise<StudioProject> {
  const config = await loadConfig(context.configPath, context.root)
  const namespaces = Object.keys(config.links ?? {})
  const specifications = await loadProjectSpecifications(
    config.specifications ?? defaultSpecificationGlob,
    config.language,
    context.root,
  )
  const profiles = profileDetails(config)
  const secrets: StudioCredential[] = []
  for (const [name, ref] of Object.entries(config.secrets ?? {})) {
    secrets.push({
      name,
      present:
        Boolean(process.env[name]) ||
        (await context.credentials.has(ref.keychain)),
    })
  }
  return {
    name: basename(context.root),
    root: context.root,
    profiles: profiles.map((profile) => profile.id),
    suites: suiteDetails(config).map((suite) => suite.name),
    specifications: await studioCatalog(
      context,
      config,
      specifications,
      namespaces,
    ),
    links: config.links ?? {},
    suiteDetails: suiteDetails(config),
    profileDetails: profiles,
    secrets,
    readiness: await studioRunReadiness(
      context,
      undefined,
      config,
      specifications,
    ),
    webProfiles: studioWebProfiles(config),
    server: studioServerSettings(config.server),
    modelProviders: modelApiKeyProviders(),
    configRevision: configRevision(
      await readConfigSource(context.configPath, context.root),
    ),
  }
}

function studioWebProfiles(config: PickleConfig): StudioWebProfile[] {
  return webProfileOptions(config).map(({ id, web }) => {
    const profile: StudioWebProfile = {
      id,
      baseUrl: web.baseUrl,
      effectiveModelName: browserModelLabel(web.browser),
      credentialVariables: browserModelApiKeyEnvNames(web.browser),
    }
    if (web.browser?.modelName) profile.modelName = web.browser.modelName
    return profile
  })
}

function studioServerSettings(
  server: ServerConfig | undefined,
): StudioServerSettings | undefined {
  if (!server) return undefined
  const settings: StudioServerSettings = {}
  if (server.command !== undefined) settings.command = server.command
  if (server.url !== undefined) settings.url = server.url
  if (server.port !== undefined) settings.port = server.port
  if (server.readinessPath !== undefined) {
    settings.readinessPath = server.readinessPath
  }
  if (server.reuseExisting !== undefined) {
    settings.reuseExisting = server.reuseExisting
  }
  return settings
}

function patchWebProfiles(
  profiles: Record<string, ProjectExecutionTargetProfile> | undefined,
  patch: NonNullable<StudioConfigPatch['webProfiles']>,
): Record<string, ProjectExecutionTargetProfile> | undefined {
  const next = { ...profiles }
  for (const [id, change] of Object.entries(patch)) {
    const profile = next[id]
    if (!profile) {
      throw new Error(
        `Unknown execution target profile "${id}". Available profiles: ${Object.keys(next).join(', ') || 'none'}.`,
      )
    }
    if (profile.adapter !== 'web') {
      throw new Error(
        `Execution target profile "${id}" uses adapter "${profile.adapter}". Select the web adapter before setting a base URL or model.`,
      )
    }
    const baseUrl = (change.baseUrl ?? profile.web?.baseUrl ?? '').trim()
    if (!baseUrl) {
      throw new Error(`Enter a base URL for execution target profile "${id}"`)
    }
    const browser = { ...profile.web?.browser }
    const modelName = change.browser?.modelName
    if (modelName === null || modelName?.trim() === '') {
      delete browser.modelName
    } else if (modelName !== undefined) {
      browser.modelName = modelName.trim()
    }
    const web = { ...profile.web, baseUrl }
    if (Object.keys(browser).length > 0) web.browser = browser
    else delete web.browser
    next[id] = { ...profile, web }
  }
  return next
}

function patchedValue<Value>(
  current: Value | undefined,
  change: Value | null | undefined,
): Value | undefined {
  if (change === null) return undefined
  return change === undefined ? current : change
}

/** Trims text; an empty value clears the field like `null`. */
function patchedText(
  current: string | undefined,
  change: string | null | undefined,
): string | undefined {
  if (change === null || change?.trim() === '') return undefined
  return patchedValue(current, change?.trim())
}

function patchServer(
  server: ServerConfig | undefined,
  patch: NonNullable<StudioConfigPatch['server']>,
): ServerConfig | undefined {
  const next: ServerConfig = {
    ...server,
    command: patchedText(server?.command, patch.command),
    url: patchedText(server?.url, patch.url),
    port: patchedValue(server?.port, patch.port),
    readinessPath: patchedText(server?.readinessPath, patch.readinessPath),
    reuseExisting: patchedValue(server?.reuseExisting, patch.reuseExisting),
  }
  const fields = Object.entries(next).filter(([, value]) => value !== undefined)
  return fields.length > 0 ? Object.fromEntries(fields) : undefined
}

function patchedConfig(
  config: PickleConfig,
  patch: StudioConfigPatch,
): PickleConfig {
  const next: PickleConfig = { ...config }
  if (patch.suites) next.suites = patch.suites
  if (patch.links) next.links = patch.links
  if (patch.secrets) next.secrets = patch.secrets
  if (patch.executionTargetProfiles) {
    next.executionTargetProfiles = patchExecutionTargetProfiles(
      config,
      patch.executionTargetProfiles,
    )
    next.executionTargetProfile = undefined
  }
  if (patch.webProfiles) {
    next.executionTargetProfiles = patchWebProfiles(
      next.executionTargetProfiles,
      patch.webProfiles,
    )
  }
  if (patch.server) next.server = patchServer(config.server, patch.server)
  return next
}

async function updateStudioConfig(
  context: StudioProjectContext,
  update: (config: PickleConfig) => PickleConfig,
  expectedRevision?: string,
): Promise<void> {
  try {
    await updateConfigFile({
      configPath: context.configPath,
      root: context.root,
      expectedRevision,
      update,
    })
  } catch (error) {
    if (error instanceof ConfigRevisionConflictError) {
      throw new StudioConfigConflictError()
    }
    throw error
  }
}

export async function patchStudioConfig(
  context: StudioProjectContext,
  patch: StudioConfigPatch,
): Promise<StudioProject> {
  await updateStudioConfig(
    context,
    (config) => patchedConfig(config, patch),
    patch.expectedRevision,
  )
  return loadStudioProject(context)
}

export async function saveStudioCredential(
  context: StudioProjectContext,
  input: { name: string; secret: string },
): Promise<StudioProject> {
  const name = input.name.trim()
  const secret = input.secret.trim()
  if (!name) throw new Error('A credential name is required')
  if (!secret) throw new Error('A credential secret is required')
  await context.credentials.set(name, secret)
  await updateStudioConfig(context, (config) => ({
    ...config,
    secrets: {
      ...config.secrets,
      [name]: { keychain: name },
    },
  }))
  return loadStudioProject(context)
}

/**
 * Runs the real model check of `pickle doctor --check-model`: one short,
 * billed request per distinct model and key. Results name profiles, models,
 * and variables only; key values never leave this process.
 */
export async function testStudioCredentials(
  context: StudioProjectContext,
  check: (browser: BrowserOptions | undefined) => Promise<ModelCheckResult> = (
    browser,
  ) => checkModelAccess(browser),
): Promise<StudioCredentialCheck> {
  const config = await loadConfig(context.configPath, context.root)
  const diagnostics = await diagnoseModelAccess(config, {
    credentials: async () => context.credentials,
    secretHandleNames: (loaded) =>
      projectSecretHandleNames(loaded, context.root),
    check,
  })
  const results = diagnostics.map(({ profileIds, diagnostic }) =>
    diagnostic.kind === 'blocked'
      ? {
          profileIds: [...profileIds],
          status: 'blocked' as const,
          message: diagnostic.message,
          remediation: diagnostic.remediation
            .map((item) => item.summary)
            .join(' '),
        }
      : {
          profileIds: [...profileIds],
          status: 'ready' as const,
          message: diagnostic.message,
        },
  )
  if (results.length === 0) {
    return {
      ready: false,
      results: [
        {
          profileIds: [],
          status: 'blocked',
          message: 'No web execution target profile uses a model.',
          remediation:
            'Select the web adapter for a profile in Settings → Target & app.',
        },
      ],
    }
  }
  return {
    ready: results.every((result) => result.status === 'ready'),
    results,
  }
}

import type { StudioRunRequest } from '../runs/run.contracts'

export interface StudioScenario {
  id: string
  name: string
  canRun?: boolean
  readiness?: StudioRunReadiness
}

export interface StudioExternalLink {
  namespace: string
  id: string
}

export interface StudioSpecification {
  id: string
  name: string
  uri: string
  state?: 'draft' | 'active' | 'deprecated'
  tags?: readonly string[]
  links?: readonly StudioExternalLink[]
  canRun?: boolean
  runReasons?: readonly string[]
  scenarios: readonly StudioScenario[]
}

export interface StudioSuite {
  name: string
  paths?: string | readonly string[]
  tagExpression?: string
  states?: readonly ('draft' | 'active' | 'deprecated')[]
  scenarioName?: string
}

export interface StudioProfile {
  id: string
  adapter: string
  capabilities?: readonly string[]
  mobile?: StudioMobileProfile
}

export interface StudioMobileProfile {
  executionTarget: 'android-emulator' | 'ios-simulator'
  application: { id: string; binaryPath?: string }
  targetId?: string
  artifactDirectory?: string
  artifacts?: readonly ('screenshot' | 'trace' | 'recording' | 'device-log')[]
  redactions?: readonly { match: string; replacement?: string }[]
  nodePath?: string
}

export interface StudioMobileTarget {
  id: string
  name: string
  state: 'booted' | 'offline'
  capabilities: readonly string[]
}

export interface StudioMobileTargetDiscovery {
  profileId: string
  executionTarget: 'android-emulator' | 'ios-simulator'
  targets: readonly StudioMobileTarget[]
  error?: string
}

export interface StudioCredential {
  name: string
  present: boolean
}

export type StudioRunReadinessCheckId =
  | 'selection'
  | 'execution-target'
  | 'model-credential'
  | 'environment'

export type StudioRunReadinessCheck =
  | { id: StudioRunReadinessCheckId; status: 'ready' }
  | { id: StudioRunReadinessCheckId; status: 'not-applicable' }
  | {
      id: StudioRunReadinessCheckId
      status: 'blocked'
      reasons: readonly [string, ...string[]]
    }

export interface StudioRunReadiness {
  ready: boolean
  reasons: readonly string[]
  checks?: readonly StudioRunReadinessCheck[]
}

/** Dev-server settings Studio can edit; `null` removes a field. */
export interface StudioServerSettings {
  command?: string
  url?: string
  port?: number
  readinessPath?: string
  reuseExisting?: boolean
}

export type StudioServerSettingsPatch = {
  [Key in keyof StudioServerSettings]?: StudioServerSettings[Key] | null
}

/** The web execution target fields Studio can edit for one profile. */
export interface StudioWebProfilePatch {
  baseUrl?: string
  browser?: {
    /** `null` removes the setting so the default model applies. */
    modelName?: string | null
  }
}

export interface StudioConfigPatch {
  /** Revision of pickle.config.jsonc the edit is based on. */
  expectedRevision?: string
  webProfiles?: Record<string, StudioWebProfilePatch>
  server?: StudioServerSettingsPatch
  suites?: Record<
    string,
    {
      paths?: string | readonly string[]
      tagExpression?: string
      states?: readonly ('draft' | 'active' | 'deprecated')[]
      scenarioName?: string
    }
  >
  executionTargetProfiles?: Record<
    string,
    {
      adapter: string
      capabilities?: readonly string[]
      mobile?: StudioMobileProfile
    }
  >
  links?: Record<string, string>
  secrets?: Record<string, { keychain: string }>
}

export interface StudioWebProfile {
  id: string
  baseUrl: string
  /** The configured model, when the profile sets one. */
  modelName?: string
  /** The model the profile runs with, including the default. */
  effectiveModelName: string
  /** Environment variables that can hold this model's API key. */
  credentialVariables: readonly string[]
}

export interface StudioModelProvider {
  id: string
  variables: readonly string[]
}

export interface StudioCredentialCheckResult {
  profileIds: readonly string[]
  status: 'ready' | 'blocked'
  message: string
  remediation?: string
}

/** The real model check of `pickle doctor --check-model`, without key values. */
export interface StudioCredentialCheck {
  ready: boolean
  results: readonly StudioCredentialCheckResult[]
}

export interface StudioAuthoringModel {
  provider: string
  name: string
}

export interface StudioProject {
  name: string
  root: string
  profiles: readonly string[]
  suites: readonly string[]
  specifications: readonly StudioSpecification[]
  model?: StudioAuthoringModel
  proposalsAvailable?: boolean
  links?: Readonly<Record<string, string>>
  suiteDetails?: readonly StudioSuite[]
  profileDetails?: readonly StudioProfile[]
  secrets?: readonly StudioCredential[]
  readiness?: StudioRunReadiness
  webProfiles?: readonly StudioWebProfile[]
  server?: StudioServerSettings
  modelProviders?: readonly StudioModelProvider[]
  /** Revision of pickle.config.jsonc when the project was loaded. */
  configRevision?: string
}

export interface StudioAuthoringGateway {
  model: StudioAuthoringModel
  propose?: (input: {
    prompt: string
    currentSource?: string
  }) => Promise<{ source: string }>
}

export interface StudioManagementGateway {
  saveConfig(patch: StudioConfigPatch): Promise<StudioProject>
  saveCredential(input: {
    name: string
    secret: string
  }): Promise<StudioProject>
  testCredentials?(): Promise<StudioCredentialCheck>
  readiness(request?: StudioRunRequest): Promise<StudioRunReadiness>
  discoverMobileTargets?(): Promise<readonly StudioMobileTargetDiscovery[]>
}

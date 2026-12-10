import type { StudioApi } from '../../lib/studio-api'
import type {
  StudioMobileProfile,
  StudioModelProvider,
  StudioProject,
  StudioServerSettings,
  StudioWebProfile,
} from '../../server/contracts'

export type StudioSuite = {
  name: string
  paths?: string | readonly string[]
  tagExpression?: string
  states?: readonly ('draft' | 'active' | 'deprecated')[]
  scenarioName?: string
}

export type StudioProfile = {
  id: string
  adapter: string
  capabilities?: readonly string[]
  mobile?: StudioMobileProfile
}

export type StudioCredential = {
  name: string
  present: boolean
}

export type ConfigurableProject = {
  suiteDetails?: readonly StudioSuite[]
  profileDetails?: readonly StudioProfile[]
  secrets?: readonly StudioCredential[]
  webProfiles?: readonly StudioWebProfile[]
  server?: StudioServerSettings
  modelProviders?: readonly StudioModelProvider[]
  configRevision?: string
  /** The default model when no web profile names one. */
  model?: { provider: string }
}

export type SettingsProps<T extends ConfigurableProject> = {
  project: T
  api: StudioApi
  onProject: (project: StudioProject) => void
  onError: (message?: string) => void
}

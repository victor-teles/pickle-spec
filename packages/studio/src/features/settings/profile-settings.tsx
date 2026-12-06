import { useState } from 'react'
import { Button } from '../../components/ui/button'
import { Label } from '../../components/ui/label'
import { Switch } from '../../components/ui/switch'
import { toast } from '../../components/ui/toast'
import type { StudioApi } from '../../lib/studio-api'
import type {
  StudioConfigPatch,
  StudioMobileProfile,
  StudioServerSettings,
  StudioWebProfile,
} from '../../server/contracts'
import { MobileProfileSettings } from './mobile-profile-settings'
import {
  SettingDescription,
  SettingField,
  type SettingOption,
  SettingSelect,
} from './setting-field'
import type {
  ConfigurableProject,
  SettingsProps,
  StudioProfile,
} from './settings-types'
import { commaSeparatedValues, saveConfigPatch } from './settings-utils'

const builtInAdapters: readonly SettingOption[] = [
  { value: 'web', label: 'Web (built-in browser)' },
  { value: 'mobile', label: 'Mobile (Android or iOS)' },
  { value: 'custom', label: 'Custom (pickle.extensions.ts)' },
]

const emptyMobileProfile: StudioMobileProfile = {
  executionTarget: 'android-emulator',
  application: { id: '', binaryPath: '' },
}

type ProfileEditor = {
  id: string
  adapter: string
  capabilities: string
  mobile: StudioMobileProfile
  baseUrl: string
  modelName: string
}

function profileEditor(
  project: ConfigurableProject,
  id: string,
): ProfileEditor {
  const profile = project.profileDetails?.find((item) => item.id === id)
  const web = project.webProfiles?.find((item) => item.id === id)
  return {
    id,
    adapter: profile?.adapter ?? 'web',
    capabilities: (profile?.capabilities ?? []).join(', '),
    mobile: profile?.mobile ?? emptyMobileProfile,
    baseUrl: web?.baseUrl ?? '',
    modelName: web?.modelName ?? '',
  }
}

function initialProfileId(project: ConfigurableProject): string {
  return (
    project.webProfiles?.[0]?.id ?? project.profileDetails?.[0]?.id ?? 'web'
  )
}

function adapterOptions(adapter: string): readonly SettingOption[] {
  if (builtInAdapters.some((option) => option.value === adapter)) {
    return builtInAdapters
  }
  return [...builtInAdapters, { value: adapter, label: adapter }]
}

function profileConfiguration(profile: StudioProfile) {
  const configuration: Omit<StudioProfile, 'id'> = {
    adapter: profile.adapter,
  }
  if (profile.capabilities) {
    configuration.capabilities = profile.capabilities
  }
  if (profile.mobile) {
    configuration.mobile = profile.mobile
  }
  return configuration
}

function existingProfiles(profiles: readonly StudioProfile[] | undefined) {
  return Object.fromEntries(
    (profiles ?? []).map((profile) => [
      profile.id,
      profileConfiguration(profile),
    ]),
  )
}

function editedProfileConfiguration(editor: ProfileEditor) {
  const selectedAdapter = editor.adapter.trim() || 'custom'
  const nextCapabilities = commaSeparatedValues(editor.capabilities)
  const configuration: Omit<StudioProfile, 'id'> = {
    adapter: selectedAdapter,
  }
  if (nextCapabilities.length) {
    configuration.capabilities = nextCapabilities
  }
  if (selectedAdapter === 'mobile') {
    configuration.mobile = {
      ...editor.mobile,
      targetId: editor.mobile.targetId?.trim() || undefined,
      application: {
        id: editor.mobile.application.id.trim(),
        binaryPath: editor.mobile.application.binaryPath?.trim() || undefined,
      },
    }
  }
  return configuration
}

function profilePatch(
  project: ConfigurableProject,
  editor: ProfileEditor,
  id: string,
): Omit<StudioConfigPatch, 'expectedRevision'> {
  const profiles = existingProfiles(project.profileDetails)
  profiles[id] = editedProfileConfiguration(editor)
  const patch: Omit<StudioConfigPatch, 'expectedRevision'> = {
    executionTargetProfiles: profiles,
  }
  if (editor.adapter === 'web') {
    patch.webProfiles = {
      [id]: {
        baseUrl: editor.baseUrl.trim(),
        browser: { modelName: editor.modelName.trim() || null },
      },
    }
  }
  return patch
}

function ProfileSelector(props: {
  profiles: readonly StudioProfile[]
  selectedId: string
  onSelect: (id: string) => void
}) {
  if (props.profiles.length === 0) return null
  return (
    <div
      className="flex flex-wrap gap-1"
      role="group"
      aria-label="Execution target profiles"
    >
      {props.profiles.map((profile) => (
        <Button
          key={profile.id}
          type="button"
          size="sm"
          variant={profile.id === props.selectedId ? 'default' : 'outline'}
          aria-pressed={profile.id === props.selectedId}
          onClick={() => props.onSelect(profile.id)}
        >
          {profile.id}
        </Button>
      ))}
    </div>
  )
}

function WebTargetFields(props: {
  editor: ProfileEditor
  webProfile?: StudioWebProfile
  onChange: (editor: ProfileEditor) => void
}) {
  if (props.editor.adapter !== 'web') return null
  const defaultModel = props.webProfile?.effectiveModelName
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SettingField
        id="web-base-url"
        label="Base URL"
        ariaLabel="Web base URL"
        description="The application address Scenarios open first, for example http://localhost:3000."
        inputMode="url"
        placeholder="http://localhost:3000"
        value={props.editor.baseUrl}
        onChange={(baseUrl) => props.onChange({ ...props.editor, baseUrl })}
      />
      <SettingField
        id="web-model"
        label="Model"
        ariaLabel="Web model"
        description={
          defaultModel && !props.editor.modelName
            ? `provider/model used for Adaptive mode. Empty uses ${defaultModel}.`
            : 'provider/model used for Adaptive mode, for example anthropic/claude-sonnet-4-6. Empty uses the default model.'
        }
        placeholder={defaultModel}
        value={props.editor.modelName}
        onChange={(modelName) => props.onChange({ ...props.editor, modelName })}
      />
    </div>
  )
}

function MobileAdapterConfiguration(props: {
  api: StudioApi
  editor: ProfileEditor
  onChange: (editor: ProfileEditor) => void
  onError: (message?: string) => void
}) {
  if (props.editor.adapter !== 'mobile') return null
  return (
    <MobileProfileSettings
      api={props.api}
      onChange={(mobile) => props.onChange({ ...props.editor, mobile })}
      onError={props.onError}
      profile={props.editor.mobile}
      profileId={props.editor.id}
    />
  )
}

function ProfileForm<T extends ConfigurableProject>(props: SettingsProps<T>) {
  const [editor, setEditor] = useState(() =>
    profileEditor(props.project, initialProfileId(props.project)),
  )
  const [saving, setSaving] = useState(false)
  const selectProfile = (id: string) =>
    setEditor(profileEditor(props.project, id))

  async function save() {
    const id = editor.id.trim()
    if (!id) return props.onError('An execution target profile id is required')
    if (editor.adapter === 'web' && !editor.baseUrl.trim()) {
      return props.onError('Enter a base URL for the web execution target')
    }
    setSaving(true)
    const saved = await saveConfigPatch(
      props,
      profilePatch(props.project, editor, id),
    )
    setSaving(false)
    if (!saved) return
    toast.add({
      type: 'success',
      title: 'Execution target profile saved',
      description: `${id} is ready for Test runs.`,
    })
  }

  return (
    <div className="space-y-4">
      <ProfileSelector
        profiles={props.project.profileDetails ?? []}
        selectedId={editor.id}
        onSelect={selectProfile}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <SettingField
          id="profile-id"
          label="Profile id"
          ariaLabel="Profile id"
          description="Name used by --profile and the Target picker. A new id adds a profile."
          value={editor.id}
          onChange={(id) => setEditor({ ...editor, id })}
        />
        <SettingSelect
          id="profile-adapter"
          label="Adapter"
          description="How Scenarios run: the built-in browser, a mobile device, or your own adapter."
          options={adapterOptions(editor.adapter)}
          value={editor.adapter}
          onChange={(adapter) => setEditor({ ...editor, adapter })}
        />
        <SettingField
          id="profile-capabilities"
          label="Capabilities"
          ariaLabel="Profile capabilities"
          description="Comma-separated. Scenarios tagged @pickle:requires:<capability> run only here."
          value={editor.capabilities}
          onChange={(capabilities) => setEditor({ ...editor, capabilities })}
        />
      </div>
      <WebTargetFields
        editor={editor}
        webProfile={props.project.webProfiles?.find(
          (item) => item.id === editor.id,
        )}
        onChange={setEditor}
      />
      <MobileAdapterConfiguration
        api={props.api}
        editor={editor}
        onChange={setEditor}
        onError={props.onError}
      />
      <Button type="button" disabled={saving} onClick={() => void save()}>
        Save execution target profile
      </Button>
    </div>
  )
}

type ServerEditor = {
  command: string
  url: string
  reuseExisting: boolean
}

function serverEditor(server: StudioServerSettings | undefined): ServerEditor {
  return {
    command: server?.command ?? '',
    url: server?.url ?? '',
    reuseExisting: server?.reuseExisting ?? false,
  }
}

function ServerForm<T extends ConfigurableProject>(props: SettingsProps<T>) {
  const [editor, setEditor] = useState(() => serverEditor(props.project.server))
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    const saved = await saveConfigPatch(props, {
      server: {
        command: editor.command.trim() || null,
        url: editor.url.trim() || null,
        reuseExisting: editor.reuseExisting || null,
      },
    })
    setSaving(false)
    if (!saved) return
    toast.add({
      type: 'success',
      title: 'Application server saved',
      description: editor.command.trim()
        ? 'pickle run starts the application before Test runs.'
        : 'Test runs use an application you start yourself.',
    })
  }

  return (
    <div
      role="group"
      aria-labelledby="server-heading"
      className="space-y-3 border-t border-border pt-4"
    >
      <div className="space-y-1">
        <h3 id="server-heading" className="text-sm font-medium">
          Application server
        </h3>
        <p className="text-xs text-muted-foreground">
          Optional. pickle run starts this command and waits for the URL before
          the first Scenario.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <SettingField
          id="server-command"
          label="Start command"
          ariaLabel="Application start command"
          description="Shell command that starts your app, for example bun run dev. Empty means you start it yourself."
          placeholder="bun run dev"
          value={editor.command}
          onChange={(command) => setEditor({ ...editor, command })}
        />
        <SettingField
          id="server-url"
          label="Ready URL"
          ariaLabel="Application ready URL"
          description="pickle run waits for this URL to respond. Required with a start command."
          inputMode="url"
          placeholder="http://localhost:3000"
          value={editor.url}
          onChange={(url) => setEditor({ ...editor, url })}
        />
      </div>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Switch
            id="server-reuse"
            aria-describedby="server-reuse-description"
            checked={editor.reuseExisting}
            onCheckedChange={(reuseExisting) =>
              setEditor({ ...editor, reuseExisting })
            }
          />
          <Label htmlFor="server-reuse">Reuse a running application</Label>
        </div>
        <SettingDescription id="server-reuse-description">
          When the URL already responds, skip the start command.
        </SettingDescription>
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={saving}
        onClick={() => void save()}
      >
        Save application server
      </Button>
    </div>
  )
}

export function ProfileSettings<T extends ConfigurableProject>(
  props: SettingsProps<T>,
) {
  return (
    <section className="space-y-4" aria-labelledby="profiles-heading">
      <div className="space-y-1">
        <h2 id="profiles-heading" className="studio-display text-sm">
          Target & app
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Where Scenarios run and how Studio reaches your application. Studio
          writes these values to pickle.config.jsonc and keeps its comments.
        </p>
      </div>
      <ProfileForm {...props} />
      <ServerForm {...props} />
    </section>
  )
}

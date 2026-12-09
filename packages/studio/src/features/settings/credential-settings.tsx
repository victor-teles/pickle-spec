import { useState } from 'react'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { ResultMark } from '../../components/ui/result-mark'
import type {
  StudioCredentialCheck,
  StudioModelProvider,
  StudioWebProfile,
} from '../../server/contracts'
import {
  studioCredentialCheckSchema,
  studioProjectSchema,
} from '../project/project.schemas'
import {
  SettingDescription,
  SettingField,
  type SettingOption,
  SettingSelect,
} from './setting-field'
import type {
  ConfigurableProject,
  SettingsProps,
  StudioCredential,
} from './settings-types'
import { reasonMessage } from './settings-utils'

const otherProvider = '__other__'

const providerLabels = new Map([
  ['anthropic', 'Anthropic'],
  ['openai', 'OpenAI'],
  ['google', 'Google'],
  ['groq', 'Groq'],
  ['cerebras', 'Cerebras'],
])

function providerOf(modelName: string | undefined): string | undefined {
  const provider = modelName?.split('/')[0]
  return provider || undefined
}

function providerOptions(
  providers: readonly StudioModelProvider[],
): SettingOption[] {
  return [
    ...providers.map((provider) => ({
      value: provider.id,
      label: providerLabels.get(provider.id) ?? provider.id,
    })),
    { value: otherProvider, label: 'Other variable' },
  ]
}

/**
 * The key variable of a model outside the provider list, such as an
 * OpenAI-compatible endpoint with its own `apiKeyEnv`.
 */
function customModelVariable(project: ConfigurableProject): string | undefined {
  const profile = project.webProfiles?.[0]
  const provider = providerOf(profile?.effectiveModelName)
  const providers = project.modelProviders ?? []
  if (!profile || providers.some((item) => item.id === provider)) {
    return undefined
  }
  return profile.credentialVariables[0]
}

function initialProvider(project: ConfigurableProject): string {
  const providers = project.modelProviders ?? []
  if (customModelVariable(project)) return otherProvider
  const configured =
    providerOf(project.webProfiles?.[0]?.effectiveModelName) ??
    project.model?.provider
  if (providers.some((provider) => provider.id === configured)) {
    return configured ?? otherProvider
  }
  return providers[0]?.id ?? otherProvider
}

function CredentialReferences(props: { secrets: readonly StudioCredential[] }) {
  if (props.secrets.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No stored keys yet. pickle.config.jsonc keeps keychain references only,
        never key values.
      </p>
    )
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Steps can use a stored credential as{' '}
        <code className="font-mono text-xs">{'<secret:NAME>'}</code>; its value
        never reaches the model.
      </p>
      <ul aria-label="Credential references" className="space-y-1 text-sm">
        {props.secrets.map((secret) => (
          <li key={secret.name} className="font-mono text-xs">
            {secret.name}
            {secret.present ? ' (present)' : ' (missing)'}
          </li>
        ))}
      </ul>
    </>
  )
}

function modelUsage(
  webProfiles: readonly StudioWebProfile[],
  provider: string,
): string | undefined {
  const profile = webProfiles[0]
  if (!profile || provider === otherProvider) return undefined
  if (providerOf(profile.effectiveModelName) === provider) {
    return `Used by ${profile.id} for ${profile.effectiveModelName}.`
  }
  return `${profile.id} uses ${profile.effectiveModelName}; change the model in Target & app to use this provider.`
}

function CredentialCheckResults(props: {
  check?: StudioCredentialCheck
  testing: boolean
}) {
  return (
    <div role="status" aria-live="polite" className="min-h-5 text-xs">
      {props.testing ? <p>Checking model keys…</p> : null}
      {!props.testing && props.check ? (
        <ul aria-label="Credential check" className="space-y-1">
          {props.check.results.map((result) => (
            <li
              key={`${result.profileIds.join(',')}:${result.message}`}
              className="flex items-start gap-2"
            >
              <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                <ResultMark
                  state={result.status === 'ready' ? 'passed' : 'failed'}
                />
              </span>
              <span>
                {result.profileIds.length > 0 ? (
                  <Badge className="mr-1">{result.profileIds.join(', ')}</Badge>
                ) : null}
                {result.message}
                {result.remediation ? (
                  <span className="block text-muted-foreground">
                    {result.remediation}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function useCredentialEditor(project: ConfigurableProject) {
  const providers = project.modelProviders ?? []
  const [provider, setProvider] = useState(() => initialProvider(project))
  const [variable, setVariable] = useState(
    () =>
      providers.find((item) => item.id === initialProvider(project))
        ?.variables[0] ?? '',
  )
  const [customName, setCustomName] = useState(
    () => customModelVariable(project) ?? '',
  )
  const [secret, setSecret] = useState('')
  const variables =
    providers.find((item) => item.id === provider)?.variables ?? []
  function selectProvider(next: string) {
    setProvider(next)
    setVariable(providers.find((item) => item.id === next)?.variables[0] ?? '')
  }
  const name = provider === otherProvider ? customName.trim() : variable
  return {
    customName,
    name,
    provider,
    secret,
    selectProvider,
    setCustomName,
    setSecret,
    setVariable,
    variable,
    variables,
  }
}

function VariableField(props: {
  editor: ReturnType<typeof useCredentialEditor>
}) {
  const { editor } = props
  if (editor.provider === otherProvider) {
    return (
      <SettingField
        id="credential-name"
        label="Variable name"
        ariaLabel="Credential name"
        description="Environment variable name the key is stored under, for example a custom model key."
        value={editor.customName}
        onChange={editor.setCustomName}
      />
    )
  }
  if (editor.variables.length > 1) {
    return (
      <SettingSelect
        id="credential-variable"
        label="Variable"
        description="The provider accepts any of these variables; Studio stores the key under the one you pick."
        options={editor.variables.map((value) => ({ value, label: value }))}
        value={editor.variable}
        onChange={editor.setVariable}
      />
    )
  }
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">Variable</p>
      <p className="font-mono text-xs" id="credential-variable">
        {editor.variable || 'No variable'}
      </p>
      <SettingDescription id="credential-variable-description">
        pickle run reads the key from this variable or from the stored
        credential.
      </SettingDescription>
    </div>
  )
}

export function CredentialSettings<T extends ConfigurableProject>(
  props: SettingsProps<T>,
) {
  const editor = useCredentialEditor(props.project)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [check, setCheck] = useState<StudioCredentialCheck>()
  const usage = modelUsage(props.project.webProfiles ?? [], editor.provider)

  async function save() {
    if (!editor.name) return props.onError('Choose a variable name for the key')
    if (!editor.secret.trim()) return props.onError('Enter the API key')
    props.onError()
    setSaving(true)
    try {
      props.onProject(
        await props.api('/api/credentials', studioProjectSchema, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: editor.name, secret: editor.secret }),
        }),
      )
      editor.setSecret('')
      setCheck(undefined)
    } catch (reason) {
      props.onError(reasonMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  async function test() {
    props.onError()
    setTesting(true)
    try {
      setCheck(
        await props.api('/api/credentials/test', studioCredentialCheckSchema, {
          method: 'POST',
        }),
      )
    } catch (reason) {
      setCheck(undefined)
      props.onError(reasonMessage(reason))
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="credentials-heading">
      <div className="space-y-1">
        <h2 id="credentials-heading" className="studio-display text-sm">
          Credentials
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Model keys for Adaptive mode. Studio stores them in your local
          keychain and shows only whether a key is present.
        </p>
      </div>
      <CredentialReferences secrets={props.project.secrets ?? []} />
      <div className="grid gap-3 sm:grid-cols-3">
        <SettingSelect
          id="credential-provider"
          label="Provider"
          description={usage ?? 'Pick the provider of the model you run.'}
          options={providerOptions(props.project.modelProviders ?? [])}
          value={editor.provider}
          onChange={editor.selectProvider}
        />
        <VariableField editor={editor} />
        <SettingField
          id="credential-key"
          label="API key"
          ariaLabel="API key"
          type="password"
          autoComplete="off"
          description={
            editor.name
              ? `Stored as ${editor.name}. The value is never shown again.`
              : 'The value is never shown again after you save it.'
          }
          value={editor.secret}
          onChange={editor.setSecret}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={saving} onClick={() => void save()}>
          Save key
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={testing}
          onClick={() => void test()}
        >
          Test key
        </Button>
        <p className="text-xs text-muted-foreground">
          Test key sends one short request to each configured model (about 15
          input tokens and a one-word reply), billed by your provider.
        </p>
      </div>
      <CredentialCheckResults check={check} testing={testing} />
    </section>
  )
}

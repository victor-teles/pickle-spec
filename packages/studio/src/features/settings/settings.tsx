import { type ReactNode, useEffect, useRef } from 'react'
import type { SettingsSection } from '../studio/studio-route'
import { CredentialSettings } from './credential-settings'
import { ExecutionCacheSettings } from './execution-cache-settings'
import { ProfileSettings } from './profile-settings'
import { RepositorySettingsContainer } from './repository-settings'
import type { ConfigurableProject, SettingsProps } from './settings-types'
import { SuiteSettings } from './suite-settings'

type SettingsPanelProps<T extends ConfigurableProject> = SettingsProps<T> & {
  section?: SettingsSection
}

export function SettingsPanel<T extends ConfigurableProject>(
  props: SettingsPanelProps<T>,
) {
  return (
    <main className="mx-auto min-w-0 max-w-5xl space-y-6 p-4 sm:p-5">
      <header className="space-y-1">
        <h1 className="studio-display text-xl">Project settings</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Configure execution, credentials, and the local repository for this
          project.
        </p>
      </header>
      <SettingsAnchor id="execution-cache" requested={props.section}>
        <ExecutionCacheSettings api={props.api} />
      </SettingsAnchor>
      <SettingsAnchor id="suites" requested={props.section}>
        <SuiteSettings {...props} />
      </SettingsAnchor>
      <SettingsAnchor id="profiles" requested={props.section}>
        <ProfileSettings {...props} />
      </SettingsAnchor>
      <SettingsAnchor id="credentials" requested={props.section}>
        <CredentialSettings {...props} />
      </SettingsAnchor>
      <SettingsAnchor id="repository" requested={props.section}>
        <RepositorySettingsContainer api={props.api} onError={props.onError} />
      </SettingsAnchor>
    </main>
  )
}

type SettingsAnchorProps = {
  children: ReactNode
  id: SettingsSection
  requested?: SettingsSection
}

function SettingsAnchor(props: SettingsAnchorProps) {
  const ref = useRef<HTMLDivElement>(null)
  const requested = props.requested === props.id

  useEffect(() => {
    if (!requested) return
    ref.current?.scrollIntoView({ block: 'start' })
    ref.current?.focus({ preventScroll: true })
  }, [requested])

  return (
    <div
      ref={ref}
      id={props.id}
      tabIndex={-1}
      className="scroll-mt-4 outline-none"
    >
      {props.children}
    </div>
  )
}

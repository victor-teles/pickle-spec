import { type ReactNode, useEffect, useRef } from 'react'
import { cn } from '../../lib/utils'
import type { SettingsField, SettingsSection } from '../studio/studio-route'
import { CredentialSettings } from './credential-settings'
import { ExecutionCacheSettings } from './execution-cache-settings'
import { ProfileSettings } from './profile-settings'
import { RepositorySettingsContainer } from './repository-settings'
import type { ConfigurableProject, SettingsProps } from './settings-types'
import { SuiteSettings } from './suite-settings'

type SettingsPanelProps<T extends ConfigurableProject> = SettingsProps<T> & {
  section?: SettingsSection
  field?: SettingsField
}

export function SettingsPanel<T extends ConfigurableProject>(
  props: SettingsPanelProps<T>,
) {
  const anchorProps = { section: props.section, field: props.field }
  return (
    <main className="mx-auto min-w-0 max-w-5xl space-y-6 p-4 sm:p-5">
      <header className="space-y-1">
        <h1 className="studio-display text-xl">Project settings</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Configure the target, model keys, suites, and the local repository.
          Changes go to pickle.config.jsonc and keep its comments.
        </p>
      </header>
      <SettingsAnchor id="profiles" first {...anchorProps}>
        <ProfileSettings {...props} />
      </SettingsAnchor>
      <SettingsAnchor id="credentials" {...anchorProps}>
        <CredentialSettings {...props} />
      </SettingsAnchor>
      <SettingsAnchor id="suites" {...anchorProps}>
        <SuiteSettings {...props} />
      </SettingsAnchor>
      <SettingsAnchor id="repository" {...anchorProps}>
        <RepositorySettingsContainer api={props.api} onError={props.onError} />
      </SettingsAnchor>
      <SettingsAnchor id="execution-cache" {...anchorProps}>
        <ExecutionCacheSettings api={props.api} />
      </SettingsAnchor>
    </main>
  )
}

type SettingsAnchorProps = {
  children: ReactNode
  id: SettingsSection
  first?: boolean
  section?: SettingsSection
  field?: SettingsField
}

/**
 * Scrolls to and focuses the requested section, or the exact field when the
 * link names one that is rendered.
 */
function SettingsAnchor(props: SettingsAnchorProps) {
  const ref = useRef<HTMLDivElement>(null)
  const requested = props.section === props.id
  const field = requested ? props.field : undefined

  useEffect(() => {
    if (!requested) return
    const target =
      (field ? globalThis.document.getElementById(field) : null) ?? ref.current
    target?.scrollIntoView({ block: field ? 'center' : 'start' })
    target?.focus({ preventScroll: true })
  }, [requested, field])

  return (
    <div
      ref={ref}
      id={props.id}
      tabIndex={-1}
      className={cn(
        'scroll-mt-4 outline-none',
        !props.first && 'border-t border-border pt-5',
      )}
    >
      {props.children}
    </div>
  )
}

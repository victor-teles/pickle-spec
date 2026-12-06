import { mobileTargetDiscoveriesSchema } from '../project/project.schemas'
import { useState } from 'react'
import { Button } from '../../components/ui/button'
import { Card, CardContent } from '../../components/ui/card'
import type { StudioApi } from '../../lib/studio-api'
import type {
  StudioMobileProfile,
  StudioMobileTargetDiscovery,
} from '../../server/contracts'
import { SettingField } from './setting-field'

type MobileProfileSettingsProps = {
  api: StudioApi
  onChange: (profile: StudioMobileProfile) => void
  onError: (message?: string) => void
  profile: StudioMobileProfile
  profileId: string
}

type MobileDiscoveryProps = Pick<
  MobileProfileSettingsProps,
  'onChange' | 'profile' | 'profileId'
> & {
  discovery: StudioMobileTargetDiscovery
}

function MobileDiscovery({
  discovery,
  onChange,
  profile,
  profileId,
}: MobileDiscoveryProps) {
  if (discovery.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {discovery.error}
      </p>
    )
  }
  if (discovery.targets.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No provisioned targets found.
      </p>
    )
  }
  return (
    <div className="flex flex-wrap gap-2">
      {discovery.targets.map((target) => (
        <Button
          key={`${discovery.profileId}:${target.id}`}
          type="button"
          size="sm"
          variant={
            discovery.profileId === profileId && target.id === profile.targetId
              ? 'default'
              : 'outline'
          }
          disabled={
            discovery.profileId !== profileId || target.state === 'offline'
          }
          onClick={() => onChange({ ...profile, targetId: target.id })}
        >
          {target.name} · {target.state}
        </Button>
      ))}
    </div>
  )
}

function reasonMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

function MobileTargetKindSelector(props: MobileProfileSettingsProps) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Mobile execution target</legend>
      <div className="flex flex-wrap gap-2">
        {(['android-emulator', 'ios-simulator'] as const).map(
          (executionTarget) => (
            <Button
              key={executionTarget}
              type="button"
              size="sm"
              variant={
                props.profile.executionTarget === executionTarget
                  ? 'default'
                  : 'outline'
              }
              aria-pressed={props.profile.executionTarget === executionTarget}
              onClick={() =>
                props.onChange({
                  ...props.profile,
                  executionTarget,
                  targetId:
                    props.profile.executionTarget === executionTarget
                      ? props.profile.targetId
                      : undefined,
                })
              }
            >
              {executionTarget === 'android-emulator'
                ? 'Android Emulator'
                : 'iOS Simulator'}
            </Button>
          ),
        )}
      </div>
    </fieldset>
  )
}

function MobileApplicationFields(props: MobileProfileSettingsProps) {
  const updateApplicationId = (id: string) =>
    props.onChange({
      ...props.profile,
      application: { ...props.profile.application, id },
    })
  const updateBinaryPath = (nextBinaryPath: string) =>
    props.onChange({
      ...props.profile,
      application: {
        id: props.profile.application.id,
        binaryPath: nextBinaryPath,
      },
    })
  const binaryPath =
    'binaryPath' in props.profile.application
      ? props.profile.application.binaryPath
      : ''
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <SettingField
        id="mobile-application-id"
        label="Application id"
        ariaLabel="Mobile application id"
        description="Package name or bundle id Pickle Spec launches."
        value={props.profile.application.id}
        onChange={updateApplicationId}
      />
      <SettingField
        id="mobile-binary-path"
        label="Application binary"
        ariaLabel="Mobile application binary path"
        description="Optional APK or app path to install before the run."
        value={binaryPath ?? ''}
        placeholder={
          'installed' in props.profile.application
            ? 'Uses the installed application'
            : undefined
        }
        onChange={updateBinaryPath}
      />
      <SettingField
        id="mobile-target-id"
        label="Target id"
        ariaLabel="Mobile target id"
        description="Emulator or simulator to use. Discover targets to pick one."
        value={props.profile.targetId ?? ''}
        onChange={(targetId) => props.onChange({ ...props.profile, targetId })}
      />
    </div>
  )
}

function MobileDiscoveries(
  props: MobileProfileSettingsProps & {
    discoveries?: readonly StudioMobileTargetDiscovery[]
  },
) {
  return props.discoveries?.map((discovery) => (
    <div key={discovery.profileId} className="space-y-2">
      <p className="text-sm font-medium">
        {discovery.profileId} · {discovery.executionTarget}
      </p>
      <MobileDiscovery
        discovery={discovery}
        onChange={props.onChange}
        profile={props.profile}
        profileId={props.profileId}
      />
    </div>
  ))
}

export function MobileProfileSettings({
  api,
  onChange,
  onError,
  profile,
  profileId,
}: MobileProfileSettingsProps) {
  const [discoveries, setDiscoveries] =
    useState<readonly StudioMobileTargetDiscovery[]>()
  const [discovering, setDiscovering] = useState(false)

  async function discoverTargets() {
    setDiscovering(true)
    onError()
    try {
      setDiscoveries(
        await api('/api/mobile-targets', mobileTargetDiscoveriesSchema),
      )
    } catch (reason) {
      onError(reasonMessage(reason))
    } finally {
      setDiscovering(false)
    }
  }

  return (
    <Card size="sm">
      <CardContent className="space-y-3">
        <MobileTargetKindSelector
          {...{ api, onChange, onError, profile, profileId }}
        />
        <MobileApplicationFields
          {...{ api, onChange, onError, profile, profileId }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={discovering}
          onClick={() => void discoverTargets()}
        >
          {discovering
            ? 'Discovering mobile targets…'
            : 'Discover mobile targets'}
        </Button>
        <MobileDiscoveries
          {...{ api, onChange, onError, profile, profileId, discoveries }}
        />
      </CardContent>
    </Card>
  )
}

import { ArrowDown01Icon, PlayCircleIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useId } from 'react'
import { Button } from '../../components/ui/button'
import { ButtonGroup } from '../../components/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select'
import type { StudioRunRequest } from '../../server/contracts'
import type { SettingsSection } from '../studio/studio-route'
import {
  type FailedOnlyRun,
  type RunBlock,
  type RunScope,
  runScopeLabel,
  runScopeRequest,
} from './run-control-model'

const allTargets = '__all__'

type RunSplitButtonProps = {
  activeProfileId?: string
  block?: RunBlock
  canCancel: boolean
  failedOnly: FailedOnlyRun
  onCancel: () => void
  onOpenSettings: (section: SettingsSection) => void
  onRun: (request: StudioRunRequest) => void
  onSelectProfile: (profileId: string | undefined) => void
  profiles: readonly string[]
  running: boolean
  scope: RunScope
  suites: readonly string[]
}

export function RunSplitButton(props: RunSplitButtonProps) {
  const reasonId = useId()
  const label = runScopeLabel(props.scope)
  const request = runScopeRequest(props.scope)
  const disabled = props.running || Boolean(props.block)
  const describedBy = props.block ? reasonId : undefined

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {props.canCancel ? (
          <Button type="button" variant="destructive" onClick={props.onCancel}>
            Cancel run
          </Button>
        ) : (
          <ButtonGroup aria-label="Run controls">
            <Button
              type="button"
              disabled={disabled}
              aria-describedby={describedBy}
              onClick={() => props.onRun(request)}
            >
              <HugeiconsIcon
                icon={PlayCircleIcon}
                strokeWidth={2}
                aria-hidden
              />
              {label}
            </Button>
            <RunOptionsMenu {...props} describedBy={describedBy} />
          </ButtonGroup>
        )}
        <TargetSelect {...props} />
      </div>
      {props.block ? (
        <p
          id={reasonId}
          className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
        >
          <span>{props.block.reason}</span>
          {props.block.settingsSection ? (
            <Button
              type="button"
              size="sm"
              variant="link"
              className="h-auto p-0 text-xs"
              onClick={() =>
                props.block?.settingsSection &&
                props.onOpenSettings(props.block.settingsSection)
              }
            >
              {props.block.settingsSection === 'credentials'
                ? 'Open Credentials settings'
                : 'Open target settings'}
            </Button>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}

function RunOptionsMenu(props: RunSplitButtonProps & { describedBy?: string }) {
  const request = runScopeRequest(props.scope)
  const disabled = props.running || Boolean(props.block)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="icon"
            aria-label="More run options"
            aria-describedby={props.describedBy}
            disabled={disabled}
          />
        }
      >
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{runScopeLabel(props.scope)}</DropdownMenuLabel>
          <RunOption
            title="Run failed only"
            description={
              props.failedOnly.available
                ? 'Rerun the failures from the last Test run.'
                : props.failedOnly.reason
            }
            disabled={!props.failedOnly.available}
            onSelect={() =>
              props.failedOnly.available &&
              props.onRun(props.failedOnly.request)
            }
          />
          <RunOption
            title="Replay only"
            description="Replay cached steps without the model. Scenarios without a usable cache fail."
            onSelect={() => props.onRun({ ...request, cacheOnly: true })}
          />
          <RunOption
            title="Refresh cache and run"
            description="Ignore cached steps, run with the model, and save a fresh cache."
            onSelect={() => props.onRun({ ...request, refreshCache: true })}
          />
        </DropdownMenuGroup>
        {props.suites.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Run suite</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {props.suites.map((suite) => (
                  <DropdownMenuItem
                    key={suite}
                    onClick={() => props.onRun({ suite })}
                  >
                    {suite}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RunOption(props: {
  description: string
  disabled?: boolean
  onSelect: () => void
  title: string
}) {
  return (
    <DropdownMenuItem
      disabled={props.disabled}
      className="flex-col items-start gap-0.5"
      onClick={props.onSelect}
    >
      <span className="font-medium">{props.title}</span>
      <span className="text-xs text-muted-foreground">{props.description}</span>
    </DropdownMenuItem>
  )
}

function TargetSelect(props: RunSplitButtonProps) {
  if (props.profiles.length === 0) return null
  const value = props.activeProfileId ?? allTargets

  return (
    <Select
      value={value}
      onValueChange={(next) =>
        props.onSelectProfile(
          next === allTargets || next === null ? undefined : next,
        )
      }
    >
      <SelectTrigger aria-label="Target" className="h-8 min-w-36">
        <SelectValue>
          {value === allTargets ? 'All targets' : props.activeProfileId}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        <SelectGroup>
          <SelectLabel>Target</SelectLabel>
          <SelectItem value={allTargets}>All targets</SelectItem>
          {props.profiles.map((profile) => (
            <SelectItem key={profile} value={profile}>
              {profile}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

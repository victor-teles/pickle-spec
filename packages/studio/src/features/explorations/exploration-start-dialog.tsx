import { type FormEvent, useId, useState } from 'react'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select'
import type { StudioApi } from '../../lib/studio-api'
import type { StudioProject } from '../../server/contracts'
import { startedRunSchema } from '../runs/run.schemas'
import {
  type ExplorationProfileChoice,
  type ExplorationStartForm,
  explorationBudget,
  explorationProfileChoices,
  explorationStartRequest,
  initialExplorationForm,
} from './exploration-start-model'

export type ExplorationStartDialogProps = {
  api: StudioApi
  project: Pick<StudioProject, 'webProfiles'>
  runsBlocked: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called with the run id once the exploration has started. */
  onStarted: (runId: string) => void | Promise<void>
}

export function ExplorationStartDialog(props: ExplorationStartDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {props.open ? <ExplorationStartPanel {...props} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ExplorationStartPanel(props: ExplorationStartDialogProps) {
  const choices = explorationProfileChoices(props.project)
  const [form, setForm] = useState(() => initialExplorationForm(choices))
  const [confirmed, setConfirmed] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  async function start() {
    const validation = explorationStartRequest(form, choices, confirmed)
    if (validation.kind !== 'ready') return
    setPending(true)
    setError(undefined)
    try {
      const started = await props.api('/api/explorations', startedRunSchema, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validation.request),
      })
      props.onOpenChange(false)
      await props.onStarted(started.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <ExplorationStartFields
      choices={choices}
      form={form}
      confirmed={confirmed}
      pending={pending}
      runsBlocked={props.runsBlocked}
      error={error}
      onChange={(next) => {
        setForm(next)
        setConfirmed(false)
      }}
      onConfirmedChange={setConfirmed}
      onCancel={() => props.onOpenChange(false)}
      onStart={() => void start()}
    />
  )
}

export type ExplorationStartFieldsProps = {
  choices: readonly ExplorationProfileChoice[]
  form: ExplorationStartForm
  confirmed: boolean
  pending: boolean
  runsBlocked: boolean
  error?: string
  onChange: (form: ExplorationStartForm) => void
  onConfirmedChange: (confirmed: boolean) => void
  onCancel: () => void
  onStart: () => void
}

/**
 * The Explore form. It states the model-call budget before anything runs, and
 * Start stays disabled until the person ticks the confirmation.
 */
export function ExplorationStartFields(props: ExplorationStartFieldsProps) {
  const ids = {
    goal: useId(),
    profile: useId(),
    session: useId(),
    maxSteps: useId(),
    timeout: useId(),
    changedSince: useId(),
    confirm: useId(),
    budget: useId(),
    error: useId(),
  }
  const { form } = props
  const budget = explorationBudget(form)
  const validation = explorationStartRequest(
    form,
    props.choices,
    props.confirmed,
  )
  const invalid = validation.kind === 'invalid' ? validation.message : undefined
  const message = props.error ?? invalid
  const blocked = props.runsBlocked
    ? 'A Test run is in progress. Wait for it to finish before exploring.'
    : undefined
  const canStart =
    validation.kind === 'ready' && !props.pending && !props.runsBlocked
  const set = (field: keyof ExplorationStartForm, value: string) =>
    props.onChange({ ...form, [field]: value })
  const selected = props.choices.find((choice) => choice.id === form.profile)

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (canStart) props.onStart()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Explore the application</DialogTitle>
        <DialogDescription>
          The model drives the running application with no Specification and
          records what looks wrong as findings in a Test run. Studio writes
          nothing to the project.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1">
        <Label htmlFor={ids.goal}>Goal</Label>
        <Input
          id={ids.goal}
          value={form.goal}
          placeholder="Check out with two notebooks"
          onChange={(event) => set('goal', event.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label id={ids.profile}>Profile</Label>
          <Select
            value={form.profile}
            onValueChange={(value) => {
              const choice = props.choices.find(
                (candidate) => candidate.id === value,
              )
              if (choice) set('profile', choice.id)
            }}
          >
            <SelectTrigger aria-labelledby={ids.profile} className="h-8 w-full">
              <SelectValue>
                {selected?.id ?? 'Choose a web profile'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {props.choices.map((choice) => (
                <SelectItem
                  key={choice.id}
                  value={choice.id}
                  disabled={!choice.local}
                >
                  {choice.id}
                  {choice.local ? '' : ' (not local)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selected ? (
            <p className="truncate font-mono text-xs text-muted-foreground">
              {selected.baseUrl}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label htmlFor={ids.session}>Session (optional)</Label>
          <Input
            id={ids.session}
            className="font-mono"
            value={form.session}
            placeholder="admin"
            onChange={(event) => set('session', event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={ids.maxSteps}>Max steps</Label>
          <Input
            id={ids.maxSteps}
            inputMode="numeric"
            className="font-mono"
            value={form.maxSteps}
            onChange={(event) => set('maxSteps', event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={ids.timeout}>Time limit (minutes)</Label>
          <Input
            id={ids.timeout}
            inputMode="numeric"
            className="font-mono"
            value={form.timeoutMinutes}
            onChange={(event) => set('timeoutMinutes', event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={ids.changedSince}>Changed since (optional)</Label>
        <Input
          id={ids.changedSince}
          className="font-mono"
          value={form.changedSince}
          placeholder="main"
          onChange={(event) => set('changedSince', event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          The names of up to 50 files changed since this git ref reach the model
          as a hint about where to look, never as a limit.
        </p>
      </div>
      <section
        id={ids.budget}
        aria-label="Model calls"
        className="space-y-1 rounded-md border border-border bg-background p-3 text-sm"
      >
        <p>
          This exploration calls the model up to{' '}
          <strong className="font-mono">{budget.maxModelCalls ?? '—'}</strong>{' '}
          times: at most two calls for each of{' '}
          <span className="font-mono">{budget.maxSteps ?? '—'}</span> steps,
          within {budget.timeoutMinutes ?? '—'} minutes. Your model provider
          bills each call.
        </p>
        <p className="text-xs text-muted-foreground">
          Only local addresses can be explored from Studio. Irreversible actions
          such as delete, pay, or sign out are blocked.
        </p>
      </section>
      <div className="flex items-start gap-2">
        <Checkbox
          id={ids.confirm}
          checked={props.confirmed}
          aria-describedby={ids.budget}
          onCheckedChange={(checked) => props.onConfirmedChange(checked)}
        />
        <Label htmlFor={ids.confirm} className="leading-snug">
          I understand this calls the model up to {budget.maxModelCalls ?? '—'}{' '}
          times.
        </Label>
      </div>
      {message || blocked ? (
        <p id={ids.error} role="alert" className="text-xs text-destructive">
          {message ?? blocked}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!canStart}
          aria-describedby={message || blocked ? ids.error : undefined}
        >
          {props.pending ? 'Starting…' : 'Start exploration'}
        </Button>
      </DialogFooter>
    </form>
  )
}

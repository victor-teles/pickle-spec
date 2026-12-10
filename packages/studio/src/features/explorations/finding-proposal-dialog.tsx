import type { ExplorationFinding } from '@pickle-spec/runner'
import { type FormEvent, useId, useState } from 'react'
import { Button } from '../../components/ui/button'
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
import type { StudioApi } from '../../lib/studio-api'
import type { StudioRunRequest } from '../../server/contracts'
import {
  authoringSetupRequiredSchema,
  documentConflictSchema,
  specificationBufferSchema,
  specificationPreviewSchema,
} from '../documents/document.schemas'
import { defaultSpecificationPath } from '../documents/specification-templates'
import {
  type FindingProposalDraft,
  proposalDraft,
  saveProposalDraft,
} from './exploration-model'

export type FindingProposalDialogProps = {
  api: StudioApi
  runId: string
  finding: ExplorationFinding
  existingUris: readonly string[]
  runsBlocked: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (request: StudioRunRequest) => Promise<void>
  onAccepted?: (uri: string) => void
}

function proposalError(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)
  let payload
  try {
    payload = JSON.parse(message)
  } catch {
    return message
  }
  if (documentConflictSchema.safeParse(payload).success) {
    return 'A file already exists at this path. Choose another path.'
  }
  const setup = authoringSetupRequiredSchema.safeParse(payload)
  return setup.success ? setup.data.message : message
}

export function FindingProposalDialog(props: FindingProposalDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {props.open ? <FindingProposalForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function useFindingProposal(props: FindingProposalDialogProps) {
  const saved = proposalDraft(props.runId, props.finding.id)
  const [path, setPath] = useState(
    saved?.uri ??
      defaultSpecificationPath(props.existingUris, props.finding.title),
  )
  const [draft, setDraft] = useState<FindingProposalDraft | undefined>(saved)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  function keep(next?: FindingProposalDraft) {
    saveProposalDraft(props.runId, props.finding.id, next)
    setDraft(next)
  }

  async function attempt(action: () => Promise<void>) {
    setPending(true)
    setError(undefined)
    try {
      await action()
    } catch (cause) {
      setError(proposalError(cause))
    } finally {
      setPending(false)
    }
  }

  const propose = () =>
    attempt(async () => {
      const preview = await props.api(
        `/api/explorations/${encodeURIComponent(props.runId)}/findings/${encodeURIComponent(props.finding.id)}/propose`,
        specificationPreviewSchema,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ uri: path }),
        },
      )
      keep({ uri: path, diff: preview.diff, source: preview.source })
    })

  const accept = (current: FindingProposalDraft) =>
    attempt(async () => {
      const written = await props.api(
        '/api/documents',
        specificationBufferSchema,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            uri: current.uri,
            source: current.source,
            create: true,
          }),
        },
      )
      keep()
      props.onAccepted?.(written.uri)
      props.onOpenChange(false)
    })

  const confirm = (current: FindingProposalDraft) =>
    attempt(async () => {
      await props.onConfirm({
        confirmFinding: {
          runId: props.runId,
          findingId: props.finding.id,
          uri: current.uri,
          source: current.source,
        },
      })
      props.onOpenChange(false)
    })

  function changePath(value: string) {
    setPath(value)
    keep()
  }

  return { path, draft, pending, error, propose, accept, confirm, changePath }
}

function FindingProposalForm(props: FindingProposalDialogProps) {
  const proposal = useFindingProposal(props)
  const pathId = useId()
  const errorId = useId()
  const draft = proposal.draft

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (draft) void proposal.accept(draft)
    else void proposal.propose()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Propose a Specification</DialogTitle>
        <DialogDescription>
          AI assistance proposes a Scenario that should fail while “
          {props.finding.title}” exists. Studio writes nothing until you accept
          the proposal.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1">
        <Label htmlFor={pathId}>Path</Label>
        <Input
          id={pathId}
          className="font-mono"
          value={proposal.path}
          aria-invalid={proposal.error ? true : undefined}
          aria-describedby={proposal.error ? errorId : undefined}
          onChange={(event) => proposal.changePath(event.target.value)}
        />
        {proposal.error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {proposal.error}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            The path must match the project's Specification files setting.
          </p>
        )}
      </div>
      {draft ? (
        <section
          aria-label="Proposed source diff"
          className="max-h-72 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs"
        >
          <pre>{draft.diff}</pre>
        </section>
      ) : null}
      {draft ? (
        <p className="text-xs text-muted-foreground">
          Run to confirm runs this unsaved proposal on the current app. If its
          Scenario fails, the finding is confirmed.
        </p>
      ) : null}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => props.onOpenChange(false)}
        >
          Cancel
        </Button>
        {draft ? (
          <Button
            type="button"
            variant="outline"
            disabled={proposal.pending || props.runsBlocked}
            onClick={() => void proposal.confirm(draft)}
          >
            Run to confirm
          </Button>
        ) : null}
        <Button
          type="submit"
          disabled={proposal.pending || proposal.path.trim().length === 0}
        >
          {draft ? 'Accept proposal' : 'Propose Specification'}
        </Button>
      </DialogFooter>
    </form>
  )
}

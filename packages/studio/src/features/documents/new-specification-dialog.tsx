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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/tabs'
import { Textarea } from '../../components/ui/textarea'
import type { StudioApi } from '../../lib/studio-api'
import {
  authoringSetupRequiredSchema,
  documentConflictSchema,
  specificationBufferSchema,
  specificationPreviewSchema,
} from './document.schemas'
import {
  defaultSpecificationPath,
  type SpecificationTemplate,
  specificationTemplates,
} from './specification-templates'

type NewSpecificationDialogProps = {
  api: StudioApi
  existingUris: readonly string[]
  onCreated: (uri: string) => void
  onOpenChange: (open: boolean) => void
  onOpenCredentials: () => void
  open: boolean
  proposalsAvailable: boolean
}

type Proposal = { diff: string; source: string }
type FormError = { message: string; setupRequired?: boolean }

function formError(cause: unknown): FormError {
  const message = cause instanceof Error ? cause.message : String(cause)
  let payload
  try {
    payload = JSON.parse(message)
  } catch {
    return { message }
  }
  if (documentConflictSchema.safeParse(payload).success) {
    return {
      message: 'A file already exists at this path. Choose another path.',
    }
  }
  const setup = authoringSetupRequiredSchema.safeParse(payload)
  if (setup.success) return { message: setup.data.message, setupRequired: true }
  return { message }
}

export function NewSpecificationDialog(props: NewSpecificationDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {props.open ? <NewSpecificationForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function NewSpecificationForm(props: NewSpecificationDialogProps) {
  const [mode, setMode] = useState<'template' | 'describe'>('template')
  const [name, setName] = useState('')
  const [pathEdited, setPathEdited] = useState(false)
  const [path, setPath] = useState('')
  const [templateId, setTemplateId] =
    useState<SpecificationTemplate['id']>('page-check')
  const [prompt, setPrompt] = useState('')
  const [proposal, setProposal] = useState<Proposal>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<FormError>()
  const pathId = useId()
  const errorId = useId()
  const nameId = useId()
  const templateLabelId = useId()
  const promptId = useId()
  const effectivePath = pathEdited
    ? path
    : defaultSpecificationPath(props.existingUris, name.trim() || prompt.trim())
  const template =
    specificationTemplates.find((candidate) => candidate.id === templateId) ??
    specificationTemplates[0]

  async function write(source: string) {
    setPending(true)
    setError(undefined)
    try {
      const written = await props.api(
        '/api/documents',
        specificationBufferSchema,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ uri: effectivePath, source, create: true }),
        },
      )
      props.onCreated(written.uri)
      props.onOpenChange(false)
    } catch (cause) {
      setError(formError(cause))
    } finally {
      setPending(false)
    }
  }

  async function propose() {
    setPending(true)
    setError(undefined)
    try {
      const preview = await props.api(
        '/api/documents/propose',
        specificationPreviewSchema,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt, uri: effectivePath }),
        },
      )
      setProposal({ diff: preview.diff, source: preview.source })
    } catch (cause) {
      setError(formError(cause))
    } finally {
      setPending(false)
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (mode === 'describe') {
      if (proposal) void write(proposal.source)
      else void propose()
      return
    }
    if (template) void write(template.source(name.trim()))
  }

  const canSubmit =
    !pending &&
    effectivePath.trim().length > 0 &&
    (mode === 'template' ? name.trim().length > 0 : prompt.trim().length > 0)

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>New Specification</DialogTitle>
        <DialogDescription>
          Studio writes a Feature file in your project. Review it and run it
          from the Specification overview.
        </DialogDescription>
      </DialogHeader>
      <Tabs
        value={mode}
        onValueChange={(value) => {
          setMode(value === 'describe' ? 'describe' : 'template')
          setProposal(undefined)
          setError(undefined)
        }}
      >
        {props.proposalsAvailable ? (
          <TabsList aria-label="How to start">
            <TabsTrigger value="template">From a template</TabsTrigger>
            <TabsTrigger value="describe">Describe it</TabsTrigger>
          </TabsList>
        ) : null}
        <TabsContent value="template" className="space-y-3 pt-2">
          <div className="space-y-1">
            <Label htmlFor={nameId}>Name</Label>
            <Input
              id={nameId}
              autoFocus
              placeholder="Checkout"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label id={templateLabelId}>Template</Label>
            <Select
              value={templateId}
              onValueChange={(value) => {
                const next = specificationTemplates.find(
                  (candidate) => candidate.id === value,
                )
                if (next) setTemplateId(next.id)
              }}
            >
              <SelectTrigger
                aria-labelledby={templateLabelId}
                className="h-8 w-full"
              >
                <SelectValue>{template?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {specificationTemplates.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {template?.description}
            </p>
          </div>
        </TabsContent>
        <TabsContent value="describe" className="space-y-3 pt-2">
          <div className="space-y-1">
            <Label htmlFor={promptId}>AI prompt</Label>
            <Textarea
              id={promptId}
              placeholder="Describe the behavior to specify"
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value)
                setProposal(undefined)
              }}
            />
            <p className="text-xs text-muted-foreground">
              AI assistance proposes Gherkin. Review the proposal before Studio
              writes it as a draft.
            </p>
          </div>
          {proposal ? (
            <section
              aria-label="Source diff"
              className="max-h-64 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs"
            >
              <pre>{proposal.diff}</pre>
            </section>
          ) : null}
        </TabsContent>
      </Tabs>
      <div className="space-y-1">
        <Label htmlFor={pathId}>Path</Label>
        <Input
          id={pathId}
          className="font-mono"
          value={effectivePath}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setPathEdited(true)
            setPath(event.target.value)
          }}
        />
        {error ? (
          <div id={errorId} role="alert" className="space-y-1">
            <p className="text-xs text-destructive">{error.message}</p>
            {error.setupRequired ? (
              <Button
                type="button"
                size="sm"
                variant="link"
                className="h-auto p-0 text-xs"
                onClick={() => {
                  props.onOpenChange(false)
                  props.onOpenCredentials()
                }}
              >
                Open Credentials settings
              </Button>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            The path must match the project's Specification files setting.
          </p>
        )}
      </div>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => props.onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {submitLabel(mode, proposal)}
        </Button>
      </DialogFooter>
    </form>
  )
}

function submitLabel(
  mode: 'template' | 'describe',
  proposal: Proposal | undefined,
): string {
  if (mode === 'template') return 'Create Specification'
  return proposal ? 'Accept proposal' : 'Propose Specification'
}

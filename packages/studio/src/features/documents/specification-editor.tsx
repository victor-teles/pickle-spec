import {
  specificationBufferSchema,
  gherkinCatalogSchema,
  specificationPreviewSchema,
  authoringSetupRequiredSchema,
  documentConflictSchema,
  diskChangedEventSchema,
  type SpecificationBuffer,
} from './document.schemas'
import { useEffect, useRef, useState } from 'react'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Label } from '../../components/ui/label'
import { Textarea } from '../../components/ui/textarea'
import type { StudioApi } from '../../lib/studio-api'
import {
  type GherkinDiagnostic,
  previewDiagnostics,
} from './gherkin-diagnostics'
import type { NavigationGuard } from '../studio/use-studio-navigation'
import { GherkinEditor } from './gherkin-editor'
import type { GherkinCatalog } from './gherkin-language'
import { SpecificationMetadataForm } from './specification-metadata'

type ReviewState = {
  title: string
  description: string
  diff: string
  confirmLabel: string
  onConfirm: () => Promise<void>
}

type ConflictState = {
  diskSource: string
  revision: string
  diff: string
}

const emptyCatalog: GherkinCatalog = { tags: [], steps: [] }

function reasonMessage(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

function proposalFailureMessage(cause: unknown): string {
  const message = reasonMessage(cause)
  try {
    return authoringSetupRequiredSchema.parse(JSON.parse(message)).message
  } catch {
    return message
  }
}

function conflictFromReason(cause: unknown): ConflictState | undefined {
  if (!(cause instanceof Error)) return undefined
  try {
    const payload = documentConflictSchema.parse(JSON.parse(cause.message))
    return {
      diskSource: payload.diskSource,
      revision: payload.revision,
      diff: payload.diff,
    }
  } catch {
    return undefined
  }
}

type SpecificationEditorProps = {
  uri: string
  initialMode?: 'view' | 'edit'
  namespaces?: readonly string[]
  linkTemplates?: Readonly<Record<string, string>>
  api: StudioApi
  onCatalogChange: () => Promise<void>
  onError: (message?: string) => void
  onModeChange?: (mode: 'view' | 'edit') => void
  registerNavigationGuard?: (guard: NavigationGuard | null) => void
}

const previewDelayMs = 400
const noDiagnostics: readonly GherkinDiagnostic[] = []

function useSpecificationEditorState(initialMode: 'view' | 'edit' = 'view') {
  const [mode, setMode] = useState<'view' | 'edit'>(initialMode)
  const [buffer, setBuffer] = useState<SpecificationBuffer>()
  const [source, setSource] = useState('')
  const [savedSource, setSavedSource] = useState('')
  const [catalog, setCatalog] = useState<GherkinCatalog>(emptyCatalog)
  const [prompt, setPrompt] = useState('')
  const [review, setReview] = useState<ReviewState>()
  const [conflict, setConflict] = useState<ConflictState>()
  const [discardOpen, setDiscardOpen] = useState(false)
  const [diagnostics, setDiagnostics] =
    useState<readonly GherkinDiagnostic[]>(noDiagnostics)
  const pendingNavigationRef = useRef<(() => void) | null>(null)
  const dirtyRef = useRef(false)
  const dirty = source !== savedSource
  dirtyRef.current = dirty
  return {
    buffer,
    catalog,
    conflict,
    diagnostics,
    dirty,
    dirtyRef,
    discardOpen,
    pendingNavigationRef,
    mode,
    prompt,
    review,
    savedSource,
    source,
    setBuffer,
    setCatalog,
    setConflict,
    setDiagnostics,
    setDiscardOpen,
    setMode,
    setPrompt,
    setReview,
    setSavedSource,
    setSource,
  }
}

type EditorState = ReturnType<typeof useSpecificationEditorState>

class SpecificationEditorController {
  constructor(
    private readonly props: SpecificationEditorProps,
    private readonly state: EditorState,
  ) {}

  setMode(mode: 'view' | 'edit'): void {
    this.state.setMode(mode)
    this.props.onModeChange?.(mode)
  }

  async load(uri: string): Promise<void> {
    const loaded = await this.props.api(
      `/api/documents?uri=${encodeURIComponent(uri)}`,
      specificationBufferSchema,
    )
    this.state.setBuffer(loaded)
    this.state.setSource(loaded.source)
    this.state.setSavedSource(loaded.source)
    this.state.setConflict(undefined)
    const nextCatalog = await this.props
      .api('/api/documents/completions', gherkinCatalogSchema)
      .catch(() => emptyCatalog)
    this.state.setCatalog(nextCatalog)
  }

  async write(nextSource: string): Promise<void> {
    if (!this.state.buffer) return
    let written: SpecificationBuffer
    try {
      written = await this.props.api(
        '/api/documents',
        specificationBufferSchema,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            uri: this.state.buffer.uri,
            source: nextSource,
            expectedRevision: this.state.buffer.revision,
          }),
        },
      )
    } catch (reason) {
      const nextConflict = conflictFromReason(reason)
      if (!nextConflict) throw reason
      this.state.setReview(undefined)
      this.state.setConflict(nextConflict)
      return
    }
    this.state.setBuffer(written)
    this.state.setSource(written.source)
    this.state.setSavedSource(written.source)
    this.state.setReview(undefined)
    this.state.setConflict(undefined)
    await this.props.onCatalogChange()
  }

  async check(): Promise<void> {
    if (!this.state.buffer || this.state.mode !== 'edit') return
    try {
      await this.props.api(
        '/api/documents/preview',
        specificationPreviewSchema,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            uri: this.state.buffer.uri,
            source: this.state.source,
          }),
        },
      )
      this.state.setDiagnostics(noDiagnostics)
    } catch (reason) {
      this.state.setDiagnostics(
        previewDiagnostics(reason)?.diagnostics ?? noDiagnostics,
      )
    }
  }

  async save(): Promise<boolean> {
    if (!this.state.dirty) return true
    this.props.onError()
    try {
      const preview = await this.props.api(
        '/api/documents/preview',
        specificationPreviewSchema,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            uri: this.state.buffer?.uri,
            source: this.state.source,
          }),
        },
      )
      await this.write(preview.source)
      this.state.setDiagnostics(noDiagnostics)
      return true
    } catch (reason) {
      const failure = previewDiagnostics(reason)
      if (failure) {
        this.state.setDiagnostics(failure.diagnostics)
        this.props.onError(
          'Fix the Gherkin errors marked in the editor before saving.',
        )
      } else {
        this.props.onError(reasonMessage(reason))
      }
      return false
    }
  }

  async propose(): Promise<void> {
    if (!this.state.buffer) return
    this.props.onError()
    try {
      const proposal = await this.props.api(
        '/api/documents/propose',
        specificationPreviewSchema,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            prompt: this.state.prompt,
            uri: this.state.buffer.uri,
            currentSource: this.state.source,
          }),
        },
      )
      this.state.setReview({
        title: 'Review AI proposal',
        description:
          'AI assistance proposes Gherkin. Accept to write the Specification after review.',
        diff: proposal.diff,
        confirmLabel: 'Accept proposal',
        onConfirm: () => this.write(proposal.source),
      })
    } catch (reason) {
      this.props.onError(proposalFailureMessage(reason))
    }
  }

  requestView(): void {
    if (this.state.dirty) {
      this.state.setDiscardOpen(true)
      return
    }
    this.setMode('view')
  }

  savedRevision(): string | undefined {
    return this.state.buffer?.revision
  }

  guardNavigation(proceed: () => void): boolean {
    if (!this.state.dirtyRef.current) return false
    this.state.pendingNavigationRef.current = proceed
    this.state.setDiscardOpen(true)
    return true
  }

  stay(): void {
    this.state.pendingNavigationRef.current = null
    this.state.setDiscardOpen(false)
  }

  async saveAndLeave(): Promise<void> {
    if (!(await this.save())) {
      this.stay()
      return
    }
    this.leave()
  }

  discardEdits(): void {
    if (!this.state.buffer) return
    this.state.setSource(this.state.buffer.source)
    this.state.setSavedSource(this.state.buffer.source)
    this.state.setDiagnostics(noDiagnostics)
    this.state.dirtyRef.current = false
    this.leave()
  }

  private leave(): void {
    const pending = this.state.pendingNavigationRef.current
    this.state.pendingNavigationRef.current = null
    this.state.setDiscardOpen(false)
    if (pending) pending()
    else this.setMode('view')
  }
}

function useEditorSynchronization(
  props: SpecificationEditorProps,
  controller: SpecificationEditorController,
  state: EditorState,
): void {
  const controllerRef = useRef(controller)
  const catalogRef = useRef(props.onCatalogChange)
  const errorRef = useRef(props.onError)
  controllerRef.current = controller
  catalogRef.current = props.onCatalogChange
  errorRef.current = props.onError
  useEffect(
    () =>
      synchronizeEditorDocument(
        props.uri,
        props.initialMode ?? 'view',
        controllerRef,
        errorRef,
      ),
    [props.initialMode, props.uri],
  )
  useEffect(
    () =>
      watchEditorDocument(
        props.uri,
        controllerRef,
        catalogRef,
        state.dirtyRef,
        state.setConflict,
      ),
    [props.uri, state.dirtyRef, state.setConflict],
  )
}

function synchronizeEditorDocument(
  uri: string,
  initialMode: 'view' | 'edit',
  controller: React.RefObject<SpecificationEditorController>,
  error: React.RefObject<(message?: string) => void>,
) {
  controller.current.setMode(initialMode)
  let cancelled = false
  void controller.current.load(uri).catch((cause: unknown) => {
    if (!cancelled) error.current(reasonMessage(cause))
  })
  return () => {
    cancelled = true
  }
}

function watchEditorDocument(
  uri: string,
  controller: React.RefObject<SpecificationEditorController>,
  onCatalogChange: React.RefObject<() => Promise<void>>,
  dirty: React.RefObject<boolean>,
  setConflict: EditorState['setConflict'],
) {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const socket = new WebSocket(
    `${protocol}//${location.host}/api/workspace/events`,
  )
  socket.addEventListener('message', (message) => {
    const parsed = diskChangedEventSchema.safeParse(
      JSON.parse(String(message.data)),
    )
    if (!parsed.success) return
    const event = parsed.data
    void onCatalogChange.current()
    if (event.uri !== uri) return
    // Studio's own save arrives as a disk change with the saved revision.
    if (event.revision === controller.current.savedRevision()) return
    if (!dirty.current) {
      void controller.current.load(uri)
      return
    }
    setConflict({
      diskSource: event.source,
      revision: event.revision,
      diff: '',
    })
  })
  return () => socket.close()
}

function useEditingSafeguards(
  props: SpecificationEditorProps,
  controller: SpecificationEditorController,
  state: EditorState,
): void {
  const controllerRef = useRef(controller)
  controllerRef.current = controller
  const editing = state.mode === 'edit'
  const { registerNavigationGuard } = props

  useEffect((): (() => void) | undefined => {
    if (!editing || !registerNavigationGuard) return undefined
    registerNavigationGuard((proceed) =>
      controllerRef.current.guardNavigation(proceed),
    )
    return () => registerNavigationGuard(null)
  }, [editing, registerNavigationGuard])

  useEffect((): (() => void) | undefined => {
    if (!editing) return undefined
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 's'
      ) {
        return
      }
      event.preventDefault()
      void controllerRef.current.save()
    }
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (state.dirtyRef.current) event.preventDefault()
    }
    addEventListener('keydown', handleKeyDown)
    addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      removeEventListener('keydown', handleKeyDown)
      removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [editing, state.dirtyRef])

  useEffect((): (() => void) | undefined => {
    if (!editing || !state.dirty) return undefined
    const timer = setTimeout(
      () => void controllerRef.current.check(),
      previewDelayMs,
    )
    return () => clearTimeout(timer)
  }, [editing, state.dirty, state.source])
}

export function SpecificationEditor(props: SpecificationEditorProps) {
  const state = useSpecificationEditorState(props.initialMode)
  const controller = new SpecificationEditorController(props, state)
  useEditorSynchronization(props, controller, state)
  useEditingSafeguards(props, controller, state)

  if (!state.buffer) {
    return (
      <p className="text-sm text-muted-foreground">Opening Specification…</p>
    )
  }
  return (
    <SpecificationEditorContent
      {...props}
      state={state}
      controller={controller}
    />
  )
}

function SpecificationEditorContent(
  props: SpecificationEditorProps & {
    state: EditorState
    controller: SpecificationEditorController
  },
) {
  const className =
    props.state.mode === 'edit'
      ? 'flex min-h-0 flex-1 flex-col gap-2 overflow-auto'
      : undefined
  return (
    <div className={className}>
      {props.state.mode === 'view' ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => props.controller.setMode('edit')}
        >
          Edit Specification
        </Button>
      ) : (
        <EditorWorkspace {...props} />
      )}
      <ReviewDialog {...props} />
      <ConflictDialog {...props} />
      <DiscardDialog state={props.state} controller={props.controller} />
    </div>
  )
}

function EditorWorkspace(
  props: SpecificationEditorProps & {
    state: EditorState
    controller: SpecificationEditorController
  },
) {
  const { state } = props
  if (!state.buffer) return null
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {state.dirty ? (
          <p role="status" className="font-mono text-xs text-muted-foreground">
            Unsaved Gherkin
          </p>
        ) : null}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => props.controller.requestView()}
          >
            View Specification
          </Button>
          <Button
            type="button"
            onClick={() => void props.controller.save()}
            disabled={!state.dirty}
          >
            Save Specification
          </Button>
        </div>
      </div>
      <SpecificationMetadataForm
        key={state.buffer.uri}
        buffer={state.buffer}
        source={state.source}
        namespaces={props.namespaces ?? []}
        templates={props.linkTemplates}
        api={props.api}
        onChange={state.setSource}
        onError={props.onError}
      />
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <GherkinEditor
          source={state.source}
          catalog={state.catalog}
          diagnostics={state.diagnostics}
          onChange={state.setSource}
          onSave={() => void props.controller.save()}
        />
        <AiAssistance state={state} controller={props.controller} />
      </div>
    </>
  )
}

function AiAssistance(props: {
  state: EditorState
  controller: SpecificationEditorController
}) {
  return (
    <div className="space-y-2 self-start rounded-lg border border-border bg-card p-3">
      <Label htmlFor="specification-prompt">AI assistance</Label>
      <Textarea
        id="specification-prompt"
        aria-label="AI prompt"
        placeholder="Describe a change to this Specification"
        value={props.state.prompt}
        onChange={(event) => props.state.setPrompt(event.target.value)}
      />
      <Button
        type="button"
        variant="outline"
        disabled={!props.state.prompt.trim()}
        onClick={() => void props.controller.propose()}
      >
        Propose change
      </Button>
    </div>
  )
}

function ReviewDialog(
  props: SpecificationEditorProps & { state: EditorState },
) {
  const review = props.state.review
  const confirm = () =>
    void review
      ?.onConfirm()
      .catch((cause: unknown) => props.onError(reasonMessage(cause)))
  return (
    <Dialog
      open={Boolean(review)}
      onOpenChange={(open) => {
        if (!open) props.state.setReview(undefined)
      }}
    >
      <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{review?.title}</DialogTitle>
          <DialogDescription>{review?.description}</DialogDescription>
        </DialogHeader>
        <section
          aria-label="Source diff"
          className="max-h-80 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs"
        >
          <pre>{review?.diff}</pre>
        </section>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => props.state.setReview(undefined)}
          >
            Cancel
          </Button>
          <Button type="button" onClick={confirm}>
            {review?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ConflictDialog(
  props: SpecificationEditorProps & {
    state: EditorState
    controller: SpecificationEditorController
  },
) {
  const conflict = props.state.conflict
  return (
    <Dialog
      open={Boolean(conflict)}
      onOpenChange={(open) => {
        if (!open) props.state.setConflict(undefined)
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Specification changed on disk</DialogTitle>
          <DialogDescription>
            {props.state.dirty
              ? 'This buffer has local edits. Review the disk version before writing.'
              : 'The Specification file changed outside Studio.'}
          </DialogDescription>
        </DialogHeader>
        <section
          aria-label="Disk version"
          className="max-h-80 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs"
        >
          <pre>{conflict?.diff || conflict?.diskSource}</pre>
        </section>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => void props.controller.load(props.uri)}
          >
            Load from disk
          </Button>
          <Button
            type="button"
            onClick={() => props.state.setConflict(undefined)}
          >
            Keep editing
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DiscardDialog(props: {
  state: EditorState
  controller: SpecificationEditorController
}) {
  const leaving = props.state.pendingNavigationRef.current !== null
  return (
    <Dialog
      open={props.state.discardOpen}
      onOpenChange={(open) => {
        if (!open) props.controller.stay()
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Discard unsaved Gherkin?</DialogTitle>
          <DialogDescription>
            {leaving
              ? 'You have unsaved edits. Save them, discard them, or stay in the editor.'
              : 'View mode will reload the last saved Specification and drop local edits.'}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => props.controller.stay()}
          >
            Keep editing
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => props.controller.discardEdits()}
          >
            Discard edits
          </Button>
          <Button
            type="button"
            onClick={() => void props.controller.saveAndLeave()}
          >
            Save and continue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

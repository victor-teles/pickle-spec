import { loadMonaco } from './monaco-env'
import type {
  IDisposable,
  languages,
  editor as monacoEditor,
} from 'monaco-editor/editor/editor.main.js'
import { type RefObject, useEffect, useRef } from 'react'
import {
  catalogFromSource,
  type GherkinCatalog,
  gherkinCompletions,
  gherkinMonarch,
} from './gherkin-language'
import type { GherkinDiagnostic } from './gherkin-diagnostics'
import { oklchToMonacoHex } from './monaco-theme-color'

const monaco = await loadMonaco()

let languageReady = false

const editorPalette = {
  canvas: 'oklch(0.183 0.002 286.18)',
  ink: 'oklch(0.88 0 0)',
  inkStrong: 'oklch(0.985 0 0)',
  body: 'oklch(0.76 0 0)',
  muted: 'oklch(0.6 0 0)',
  mutedSoft: 'oklch(0.45 0 0)',
  hairline: 'oklch(1 0 0 / 0.12)',
  hairlineStrong: 'oklch(1 0 0 / 0.14)',
  surfaceStrong: 'oklch(1 0 0 / 0.075)',
  canvasSoft: 'oklch(1 0 0 / 0.025)',
  scrollbar: 'oklch(1 0 0 / 0.14)',
  scrollbarHover: 'oklch(1 0 0 / 0.22)',
} as const

type EditorPaletteColor = keyof typeof editorPalette

function editorColor(color: EditorPaletteColor) {
  return oklchToMonacoHex(editorPalette[color])
}

function tokenColor(color: EditorPaletteColor) {
  return oklchToMonacoHex(editorPalette[color], { omitHash: true })
}

const gherkinThemeColors = {
  'editor.background': editorColor('canvas'),
  'editor.foreground': editorColor('ink'),
  'editorLineNumber.foreground': editorColor('mutedSoft'),
  'editorLineNumber.activeForeground': editorColor('body'),
  'editorCursor.foreground': editorColor('inkStrong'),
  'editor.selectionBackground': editorColor('hairline'),
  'editor.inactiveSelectionBackground': editorColor('surfaceStrong'),
  'editor.lineHighlightBackground': editorColor('canvasSoft'),
  'editorWidget.background': editorColor('canvas'),
  'editorWidget.border': editorColor('hairlineStrong'),
  'editorSuggestWidget.background': editorColor('canvas'),
  'editorSuggestWidget.border': editorColor('hairlineStrong'),
  'editorSuggestWidget.foreground': editorColor('ink'),
  'editorSuggestWidget.selectedBackground': editorColor('surfaceStrong'),
  'editorSuggestWidget.highlightForeground': editorColor('inkStrong'),
  focusBorder: editorColor('ink'),
  'scrollbarSlider.background': editorColor('scrollbar'),
  'scrollbarSlider.hoverBackground': editorColor('scrollbarHover'),
}

const gherkinThemeRules: monacoEditor.ITokenThemeRule[] = [
  { token: 'keyword', foreground: tokenColor('inkStrong'), fontStyle: 'bold' },
  { token: 'comment', foreground: tokenColor('muted') },
  { token: 'tag', foreground: tokenColor('body') },
  { token: 'table', foreground: tokenColor('muted') },
  { token: 'string', foreground: tokenColor('ink') },
  { token: 'placeholder', foreground: tokenColor('body') },
]

function completionSuggestions(
  catalogRef: { current: GherkinCatalog },
  model: Parameters<
    languages.CompletionItemProvider['provideCompletionItems']
  >[0],
  position: Parameters<
    languages.CompletionItemProvider['provideCompletionItems']
  >[1],
) {
  const line = model
    .getLineContent(position.lineNumber)
    .slice(0, position.column - 1)
  const local = catalogFromSource(model.getValue())
  const items = gherkinCompletions({
    line,
    catalog: {
      tags: [...local.tags, ...catalogRef.current.tags],
      steps: [...local.steps, ...catalogRef.current.steps],
    },
  })
  const word = model.getWordUntilPosition(position)
  return {
    suggestions: items.map((item) => ({
      label: item.label,
      kind: {
        keyword: monaco.languages.CompletionItemKind.Keyword,
        tag: monaco.languages.CompletionItemKind.Constant,
        step: monaco.languages.CompletionItemKind.Snippet,
      }[item.kind],
      insertText: item.insertText,
      detail: item.detail,
      range: {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn:
          item.replaceFrom === undefined
            ? word.startColumn
            : item.replaceFrom + 1,
        endColumn:
          item.replaceFrom === undefined ? word.endColumn : position.column,
      },
    })),
  }
}

function registerGherkinLanguage(catalogRef: { current: GherkinCatalog }) {
  if (languageReady) return
  languageReady = true
  monaco.languages.register({
    id: 'gherkin',
    extensions: ['.feature'],
    aliases: ['Gherkin'],
  })
  monaco.languages.setMonarchTokensProvider('gherkin', gherkinMonarch)
  monaco.languages.registerCompletionItemProvider('gherkin', {
    triggerCharacters: ['@', ' ', '\t'],
    provideCompletionItems(model, position) {
      return completionSuggestions(catalogRef, model, position)
    },
  })
  monaco.editor.defineTheme('pickle-studio-dark', {
    base: 'vs-dark',
    inherit: false,
    colors: gherkinThemeColors,
    rules: gherkinThemeRules,
  })
}

function useCreateGherkinEditor(input: {
  hostRef: RefObject<HTMLDivElement | null>
  editorRef: RefObject<monacoEditor.IStandaloneCodeEditor | null>
  catalogRef: RefObject<GherkinCatalog>
  onChangeRef: RefObject<(source: string) => void>
  onSaveRef: RefObject<(() => void) | undefined>
  emittedSource: RefObject<string>
  initialSource: RefObject<string>
}): void {
  const {
    hostRef,
    editorRef,
    catalogRef,
    onChangeRef,
    onSaveRef,
    emittedSource,
    initialSource,
  } = input
  useEffect((): (() => void) | undefined => {
    const host = hostRef.current
    if (!host) return undefined
    registerGherkinLanguage(catalogRef)
    const instance = monaco.editor.create(host, {
      value: initialSource.current,
      language: 'gherkin',
      theme: 'pickle-studio-dark',
      ariaLabel: 'Gherkin source',
      automaticLayout: true,
      fontFamily:
        '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 20,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 12, bottom: 12 },
      tabSize: 2,
      insertSpaces: true,
      wordWrap: 'on',
      renderLineHighlight: 'line',
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
      quickSuggestions: { other: true, comments: false, strings: true },
      suggestOnTriggerCharacters: true,
      wordBasedSuggestions: 'off',
    })
    editorRef.current = instance
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () =>
      onSaveRef.current?.(),
    )
    const subscription: IDisposable = instance.onDidChangeModelContent(() => {
      const next = instance.getValue()
      emittedSource.current = next
      onChangeRef.current(next)
    })
    return () => {
      subscription.dispose()
      instance.dispose()
      editorRef.current = null
    }
  }, [
    catalogRef,
    editorRef,
    emittedSource,
    hostRef,
    initialSource,
    onChangeRef,
    onSaveRef,
  ])
}

function useGherkinMarkers(
  editorRef: RefObject<monacoEditor.IStandaloneCodeEditor | null>,
  diagnostics: readonly GherkinDiagnostic[],
): void {
  useEffect(() => {
    const model = editorRef.current?.getModel()
    if (!model) return
    monaco.editor.setModelMarkers(
      model,
      'pickle-gherkin',
      diagnostics.map((diagnostic) => ({
        severity: monaco.MarkerSeverity.Error,
        message: diagnostic.message,
        startLineNumber: diagnostic.line,
        startColumn: diagnostic.column,
        endLineNumber: diagnostic.line,
        endColumn: model.getLineMaxColumn(
          Math.min(diagnostic.line, model.getLineCount()),
        ),
      })),
    )
  }, [diagnostics, editorRef])
}

const noDiagnostics: readonly GherkinDiagnostic[] = []

export function GherkinEditor(props: {
  source: string
  catalog: GherkinCatalog
  diagnostics?: readonly GherkinDiagnostic[]
  onChange: (source: string) => void
  onSave?: () => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monacoEditor.IStandaloneCodeEditor | null>(null)
  const catalogRef = useRef(props.catalog)
  const onChangeRef = useRef(props.onChange)
  const onSaveRef = useRef(props.onSave)
  const emittedSource = useRef(props.source)
  const initialSource = useRef(props.source)
  catalogRef.current = props.catalog
  onChangeRef.current = props.onChange
  onSaveRef.current = props.onSave

  useCreateGherkinEditor({
    hostRef,
    editorRef,
    catalogRef,
    onChangeRef,
    onSaveRef,
    emittedSource,
    initialSource,
  })
  useGherkinMarkers(editorRef, props.diagnostics ?? noDiagnostics)

  useEffect((): (() => void) | undefined => {
    const instance = editorRef.current
    if (!instance) return
    if (props.source === emittedSource.current) return
    emittedSource.current = props.source
    if (instance.getValue() !== props.source) instance.setValue(props.source)
  }, [props.source])

  return (
    <div
      ref={hostRef}
      className="gherkin-editor-host relative z-10 h-full overflow-visible rounded-lg border border-border bg-secondary"
    />
  )
}

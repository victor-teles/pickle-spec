export type StudioShortcut = {
  keys: readonly string[]
  description: string
}

// The Studio guide's shortcut table mirrors this list.
export const studioShortcuts: readonly StudioShortcut[] = [
  {
    keys: ['⌘', 'K'],
    description: 'Open Studio commands (Ctrl+K on Windows and Linux)',
  },
  {
    keys: ['⌘', 'S'],
    description: 'Save the Specification in the editor (Ctrl+S)',
  },
  { keys: ['?'], description: 'Show keyboard shortcuts' },
  {
    keys: ['Esc'],
    description: 'Close a dialog, menu, or the command palette',
  },
]

/** True when a keystroke should go to a text field rather than Studio. */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target.closest('.monaco-editor')) return true
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

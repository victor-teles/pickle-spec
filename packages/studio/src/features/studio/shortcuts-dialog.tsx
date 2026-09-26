import { useEffect } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Kbd, KbdGroup } from '../../components/ui/kbd'
import { isTextEntryTarget, studioShortcuts } from './studio-shortcuts'

type ShortcutsDialogProps = {
  onOpenChange: (open: boolean) => void
  open: boolean
}

export function useShortcutListKey(onOpen: () => void): void {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== '?' || event.metaKey || event.ctrlKey) return
      if (isTextEntryTarget(event.target)) return
      event.preventDefault()
      onOpen()
    }
    addEventListener('keydown', handleKeyDown)
    return () => removeEventListener('keydown', handleKeyDown)
  }, [onOpen])
}

export function ShortcutsDialog(props: ShortcutsDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Every Studio action is also reachable with Tab and Enter.
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-border text-sm">
          {studioShortcuts.map((shortcut) => (
            <div
              key={shortcut.description}
              className="flex items-center justify-between gap-4 py-2"
            >
              <dt className="text-muted-foreground">{shortcut.description}</dt>
              <dd>
                <KbdGroup>
                  {shortcut.keys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </KbdGroup>
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}

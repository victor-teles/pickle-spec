import { useRef } from 'react'
import { Button, buttonVariants } from '../../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu'
import { Input } from '../../../components/ui/input'

type RunsHeaderProps = {
  selectedRunCount: number
  onCompareSelected: () => void
  onImportArchive: (file?: File) => void
  /** Opens the Explore dialog; absent when this Studio cannot start explorations. */
  onExplore?: () => void
}

export function RunsHeader(props: RunsHeaderProps) {
  const importInput = useRef<HTMLInputElement>(null)
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
      <div className="space-y-1">
        <h1 id="runs-title" className="studio-display text-lg sm:text-xl">
          Runs
        </h1>
        <p className="text-sm text-muted-foreground">
          Live progress and persisted Test runs across every Specification.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {props.selectedRunCount > 0 ? (
          <p role="status" className="text-xs text-muted-foreground">
            {props.selectedRunCount} of 2 runs selected for comparison
          </p>
        ) : null}
        <Input
          ref={importInput}
          type="file"
          accept="application/json,.json"
          aria-label="Import run archive"
          tabIndex={-1}
          className="hidden"
          onChange={(event) => {
            props.onImportArchive(event.currentTarget.files?.[0])
            event.currentTarget.value = ''
          }}
        />
        {props.onExplore ? (
          <Button type="button" variant="outline" onClick={props.onExplore}>
            Explore…
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger
            type="button"
            className={buttonVariants({ variant: 'outline' })}
          >
            Run history actions
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Run history</DropdownMenuLabel>
              <DropdownMenuItem
                disabled={props.selectedRunCount !== 2}
                onClick={props.onCompareSelected}
              >
                Compare selected runs
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => importInput.current?.click()}>
                Import run archive…
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}

import { InformationCircleIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type { ReactNode } from 'react'
import { Button } from '../../components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '../../components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { cn } from '../../lib/utils'
import {
  displayGlossary,
  type GlossaryTermId,
  glossaryTermOrder,
} from './display-glossary'

type GlossaryTermProps = {
  id: GlossaryTermId
  /** Visible text; defaults to the plain-language label. */
  children?: ReactNode
  className?: string
}

/**
 * Renders a plain-language label with a keyboard-reachable explanation.
 * The tooltip names the domain term so readers can match it to docs and data.
 */
export function GlossaryTerm(props: GlossaryTermProps) {
  const entry = displayGlossary[props.id]
  return (
    <span className={cn('inline-flex items-center gap-0.5', props.className)}>
      <span>{props.children ?? entry.label}</span>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`About ${entry.term}`}
              className="size-6 rounded-md"
            />
          }
        >
          <HugeiconsIcon
            icon={InformationCircleIcon}
            strokeWidth={1.5}
            aria-hidden="true"
            className="size-3.5"
          />
        </TooltipTrigger>
        <TooltipContent className="block max-w-xs">
          <span className="block font-medium">{entry.term}</span>
          <span className="block">{entry.description}</span>
        </TooltipContent>
      </Tooltip>
    </span>
  )
}

type GlossaryPopoverProps = {
  terms?: readonly GlossaryTermId[]
}

/** The single "What does this mean?" explainer for Studio result screens. */
export function GlossaryPopover(props: GlossaryPopoverProps) {
  const terms = props.terms ?? glossaryTermOrder
  return (
    <Popover>
      <PopoverTrigger
        render={<Button type="button" variant="ghost" size="sm" />}
      >
        What does this mean?
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <PopoverHeader>
          <PopoverTitle>Result terms</PopoverTitle>
          <PopoverDescription>
            Plain-language meaning of the terms used in run evidence.
          </PopoverDescription>
        </PopoverHeader>
        <dl className="space-y-3">
          {terms.map((id) => {
            const entry = displayGlossary[id]
            return (
              <div key={id} className="space-y-0.5">
                <dt className="font-medium text-foreground">
                  {entry.label}{' '}
                  <span className="font-normal text-muted-foreground">
                    ({entry.term})
                  </span>
                </dt>
                <dd className="text-muted-foreground">{entry.description}</dd>
              </div>
            )
          })}
        </dl>
      </PopoverContent>
    </Popover>
  )
}

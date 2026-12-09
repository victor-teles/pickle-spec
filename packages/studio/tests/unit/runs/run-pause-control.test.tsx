import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import {
  RunPauseControl,
  runPauseStatus,
} from '../../../src/features/runs/run-pause-control'

function control(pause?: { paused: boolean; waitingSteps: number }) {
  const onPause = vi.fn()
  const onResume = vi.fn()
  const element = RunPauseControl({ pause, onPause, onResume })
  return { element, markup: renderToStaticMarkup(element), onPause, onResume }
}

type ElementProps = {
  children?: ReactNode
  type?: string
  onClick?: () => void
}

function isButton(child: ReactNode): child is ReactElement<ElementProps> {
  return isValidElement<ElementProps>(child) && child.props.type === 'button'
}

/** The rendered button's click handler, as a keyboard or pointer press calls it. */
function pressButton(element: ReactElement<ElementProps>): void {
  const button = [element.props.children].flat().find(isButton)
  button?.props.onClick?.()
}

test('offers Pause after step while the run is not paused', () => {
  const running = control()
  expect(running.markup).toContain('<button')
  expect(running.markup).toContain('type="button"')
  expect(running.markup).toContain('Pause after step')
  expect(running.markup).toContain('role="status"')
  pressButton(running.element)
  expect(running.onPause).toHaveBeenCalledTimes(1)
  expect(running.onResume).not.toHaveBeenCalled()
})

test('offers Resume and announces the pause state once paused', () => {
  const pausing = control({ paused: true, waitingSteps: 0 })
  expect(pausing.markup).toContain('Resume test run')
  expect(pausing.markup).toContain('Pausing after the current step')
  pressButton(pausing.element)
  expect(pausing.onResume).toHaveBeenCalledTimes(1)
  expect(pausing.onPause).not.toHaveBeenCalled()

  expect(control({ paused: true, waitingSteps: 1 }).markup).toContain(
    'Paused before the next step',
  )
})

test('describes each pause state in words', () => {
  expect(runPauseStatus()).toBe('')
  expect(runPauseStatus({ paused: false, waitingSteps: 0 })).toBe('')
  expect(runPauseStatus({ paused: true, waitingSteps: 3 })).toBe(
    'Paused: 3 Scenarios wait for their next step',
  )
})

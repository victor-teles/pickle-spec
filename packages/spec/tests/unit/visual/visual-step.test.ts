import { describe, expect, test } from 'vitest'
import type { ScenarioStep } from '../../../src/parsing/specification'
import {
  isVisualStep,
  visualBaselinePath,
  visualStepOf,
} from '../../../src/visual/visual-step'

function step(
  text: string,
  options: Partial<Pick<ScenarioStep, 'type' | 'argument'>> = {},
): ScenarioStep {
  return {
    keyword: 'Then ',
    text,
    type: options.type ?? 'outcome',
    argument: options.argument,
  }
}

describe('visualStepOf', () => {
  test('recognizes the viewport, full page, and element phrasings', () => {
    expect(
      visualStepOf(step('the page matches the "checkout" screenshot')),
    ).toEqual({
      kind: 'visual',
      visual: {
        name: 'checkout',
        scope: 'viewport',
        mask: [],
        threshold: 0.2,
        maxDiffPixels: 0,
      },
    })
    expect(
      visualStepOf(
        step('The full page matches the "Checkout Full" screenshot.'),
      ),
    ).toMatchObject({
      kind: 'visual',
      visual: { name: 'Checkout Full', scope: 'full-page' },
    })
    expect(
      visualStepOf(
        step('the "[data-testid=cart]" element matches the "cart" screenshot'),
      ),
    ).toMatchObject({
      kind: 'visual',
      visual: { name: 'cart', scope: 'element', element: '[data-testid=cart]' },
    })
  })

  test('ignores steps that are not visual', () => {
    expect(visualStepOf(step('the page shows "checkout"'))).toBeUndefined()
    expect(visualStepOf(step('I am on "/checkout"'))).toBeUndefined()
    expect(isVisualStep(step('the page matches the "a" screenshot'))).toBe(true)
    expect(isVisualStep(step('the cart is empty'))).toBe(false)
  })

  test('reads options from a two-column data table', () => {
    const parsed = visualStepOf(
      step('the page matches the "checkout" screenshot', {
        argument: {
          dataTable: [
            ['option', 'value'],
            ['mask', '.clock'],
            ['Mask', '#ad'],
            ['threshold', '0.1'],
            ['max-diff-pixels', '25'],
          ],
        },
      }),
    )
    expect(parsed).toMatchObject({
      kind: 'visual',
      visual: { mask: ['.clock', '#ad'], threshold: 0.1, maxDiffPixels: 25 },
    })
  })

  test.each([
    [[['color', 'red']], 'Unknown visual comparison option "color"'],
    [[['threshold', '2']], 'threshold must be from 0 to 1'],
    [[['threshold', 'loose']], 'threshold must be a number from 0 to 1'],
    [[['max diff pixels', '-1']], 'max diff pixels must be a non-negative'],
    [[['mask', '']], 'A mask option needs a CSS selector'],
    [[['mask']], 'two cells'],
    [[['mask', '<selector>']], 'cannot use Examples variables'],
  ])('refuses invalid options %j', (dataTable, message) => {
    const parsed = visualStepOf(
      step('the page matches the "checkout" screenshot', {
        argument: { dataTable },
      }),
    )
    expect(parsed?.kind).toBe('invalid')
    expect(parsed?.kind === 'invalid' ? parsed.message : '').toContain(message)
  })

  test('refuses non-outcome steps, variables, secrets, and unsafe names', () => {
    const messages = [
      step('the page matches the "checkout" screenshot', { type: 'action' }),
      step('the page matches the "<page>" screenshot'),
      step('the page matches the "<secret:TOKEN>" screenshot'),
      step('the page matches the "../escape" screenshot'),
      step('the page matches the "" screenshot'),
      step('the "<row>" element matches the "cart" screenshot'),
      step('the page matches the "x" screenshot', {
        argument: { docString: 'mask: .clock' },
      }),
    ].map((value) => {
      const parsed = visualStepOf(value)
      return parsed?.kind === 'invalid' ? parsed.message : parsed?.kind
    })
    expect(messages).toEqual([
      'Visual comparison steps must be outcome (Then) steps',
      'A screenshot name cannot use Examples variables or secret handles',
      'A screenshot name cannot use Examples variables or secret handles',
      expect.stringContaining('must start with a letter or digit'),
      expect.stringContaining('must start with a letter or digit'),
      'An element selector cannot use Examples variables or secret handles',
      'Visual comparison options use a data table, not a doc string',
    ])
  })
})

describe('visualBaselinePath', () => {
  test('places baselines beside the Specification', () => {
    expect(
      visualBaselinePath('features/checkout.feature', 'checkout', 'desktop'),
    ).toBe('features/checkout.feature-snapshots/checkout-desktop.png')
    expect(visualBaselinePath('root.feature', 'Cart Total', 'Mobile Web')).toBe(
      'root.feature-snapshots/cart-total-mobile-web.png',
    )
    expect(
      visualBaselinePath('features\\nested\\a.feature', 'x', '../../etc'),
    ).toBe('features/nested/a.feature-snapshots/x-.-.-etc.png')
  })
})

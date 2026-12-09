import type { ScenarioStep } from '@pickle-spec/spec'
import { describe, expect, test } from 'vitest'
import {
  handoffInstruction,
  observeInstruction,
  promptFor,
} from '../../../src/execution-cache/web-step'

const addBackpack: ScenarioStep = {
  keyword: 'When',
  text: 'I add "Sauce Labs Backpack" to the cart',
  type: 'action',
}

const badgeCount: ScenarioStep = {
  keyword: 'Then',
  text: 'the shopping cart badge should show 2 items',
  type: 'outcome',
}

describe('observeInstruction', () => {
  test('asks Stagehand to find action controls by type and label', () => {
    expect(observeInstruction(addBackpack)).toBe(
      'Find the controls, by type and visible label, needed to: ' +
        promptFor(addBackpack),
    )
  })

  test('asks Stagehand to find assertion elements without clicking', () => {
    expect(observeInstruction(badgeCount)).toBe(
      'Find the elements, by type and visible label, that confirm this ' +
        `expectation. Do not click or type. Expectation: ${promptFor(badgeCount)}`,
    )
  })
})

describe('handoffInstruction', () => {
  test('lists the replayed steps with secret names only', () => {
    const instruction = observeInstruction(addBackpack)

    const prompt = handoffInstruction(instruction, {
      reason: 'target-not-found',
      replayedSteps: [
        'Given I am on the login page',
        'When I type <secret:ADMIN_PASSWORD> into the password field',
      ],
    })

    expect(prompt).toBe(
      `${instruction}\n\nReplay already completed these steps on the ` +
        'current page; do not repeat them:\n' +
        '1. Given I am on the login page\n' +
        '2. When I type %ADMIN_PASSWORD% into the password field',
    )
  })

  test('leaves the instruction unchanged without a hand-off', () => {
    const instruction = observeInstruction(addBackpack)
    expect(handoffInstruction(instruction)).toBe(instruction)
  })
})

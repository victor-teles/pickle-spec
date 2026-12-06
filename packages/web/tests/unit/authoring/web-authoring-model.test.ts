import { localBrowser, Stagehand } from '@browserbasehq/stagehand'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import { createWebAuthoringModel } from '../../../index'

type LaunchedBrowser = Awaited<ReturnType<typeof localBrowser.launch>>
type StagehandCreateInput = Parameters<typeof Stagehand.create>[0]

describe('createWebAuthoringModel', () => {
  afterEach(() => vi.restoreAllMocks())

  test('generates text with the profile model on a headless browser and closes it', async () => {
    const browser = mock<LaunchedBrowser>({ close: vi.fn(async () => {}) })
    const stagehand = mock<Stagehand>({ close: vi.fn(async () => {}) })
    stagehand.extract.mockResolvedValue(
      mock<Awaited<ReturnType<Stagehand['extract']>>>({
        data: { text: 'Feature: Checkout' },
      }),
    )
    const launch = vi.spyOn(localBrowser, 'launch').mockResolvedValue(browser)
    let created: StagehandCreateInput | undefined
    vi.spyOn(Stagehand, 'create').mockImplementation(async (input) => {
      created = input
      return stagehand
    })

    const text = await createWebAuthoringModel({
      browser: {
        headless: false,
        modelName: 'openai/gpt-4.1',
        modelApiKey: 'test-openai-key',
      },
    }).generate({ systemPrompt: 'Write Gherkin.', instruction: 'Checkout' })

    expect(text).toBe('Feature: Checkout')
    expect(launch).toHaveBeenCalledWith({ headless: true })
    expect(created?.model).toEqual({
      modelName: 'openai/gpt-4.1',
      apiKey: 'test-openai-key',
    })
    expect(created?.systemPrompt).toBe('Write Gherkin.')
    expect(created?.cache).toBe(false)
    expect(stagehand.extract.mock.calls[0]?.[0]).toBe('Checkout')
    expect(stagehand.close.mock.calls).toHaveLength(1)
    expect(browser.close.mock.calls).toHaveLength(1)
  })

  test('closes the browser when the model call fails', async () => {
    const browser = mock<LaunchedBrowser>({ close: vi.fn(async () => {}) })
    const stagehand = mock<Stagehand>({ close: vi.fn(async () => {}) })
    stagehand.extract.mockRejectedValue(new Error('rate limited'))
    vi.spyOn(localBrowser, 'launch').mockResolvedValue(browser)
    vi.spyOn(Stagehand, 'create').mockResolvedValue(stagehand)

    await expect(
      createWebAuthoringModel({
        browser: { modelName: 'openai/gpt-4.1', modelApiKey: 'key' },
      }).generate({ systemPrompt: 'Write Gherkin.', instruction: 'Checkout' }),
    ).rejects.toThrow('rate limited')
    expect(browser.close.mock.calls).toHaveLength(1)
  })
})

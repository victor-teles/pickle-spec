import { expect, test } from 'vitest'
import { guideText, guideTopics } from '../../../src/agents/guide'
import { readSkill } from '../../../src/agents/skill'

test('without a topic the guide prints the overview and every topic', async () => {
  const text = guideText(await readSkill())

  expect(text).toContain('Pickle Spec runs Gherkin Specifications')
  expect(text).not.toContain('name: pickle-spec')
  for (const topic of guideTopics) {
    expect(text).toMatch(new RegExp(`^  ${topic.name} +${topic.summary}$`, 'm'))
  }
})

test.each([
  ['setup', '## 1. Set up the project'],
  ['writing', '## 2. Write a Specification'],
  ['running', '## 6. When to use `--cache-only`'],
  ['debugging', 'trace.md'],
  ['mcp', 'open_session'],
  ['ci', '## 8. CI'],
])('guide %s prints its skill sections', async (topic, expected) => {
  const text = guideText(await readSkill(), topic)

  expect(text).toContain(expected)
  expect(text).toContain('## Do not')
})

test('running prints its three sections in order and nothing else', async () => {
  const text = guideText(await readSkill(), 'running')
  const headings = text.match(/^## .*/gm)

  expect(headings?.map((heading) => heading.slice(0, 6))).toEqual([
    '## 3. ',
    '## 4. ',
    '## 6. ',
    '## Do ',
  ])
})

test('an unknown topic names the valid topics', async () => {
  const skill = await readSkill()

  expect(() => guideText(skill, 'deploy')).toThrow(
    'Unknown guide topic "deploy". Topics: setup, writing, running, debugging, mcp, ci.',
  )
})

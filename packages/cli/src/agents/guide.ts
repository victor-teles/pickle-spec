import { parseSkill, readSkill } from './skill'

interface GuideTopic {
  name: string
  summary: string
  /** Skill section keys, in print order. */
  sections: readonly string[]
}

/** `pickle guide` topics and the skill sections each one prints. */
export const guideTopics: readonly GuideTopic[] = [
  {
    name: 'setup',
    summary: 'set up a project and connect a coding agent',
    sections: ['1'],
  },
  {
    name: 'writing',
    summary: 'write Specifications, sessions, and secret handles',
    sections: ['2'],
  },
  {
    name: 'running',
    summary: 'check, run, and replay without a model',
    sections: ['3', '4', '6'],
  },
  {
    name: 'debugging',
    summary: 'read results and failure traces',
    sections: ['5'],
  },
  {
    name: 'mcp',
    summary: 'use the pickle mcp tools and live browser sessions',
    sections: ['7'],
  },
  { name: 'ci', summary: 'run and report in CI', sections: ['8'] },
]

const alwaysPrinted = 'Do not'

function topicList(): string {
  const width = Math.max(...guideTopics.map(({ name }) => name.length))
  return guideTopics
    .map(({ name, summary }) => `  ${name.padEnd(width)}  ${summary}`)
    .join('\n')
}

/**
 * Offline guidance for coding agents, printed from the agent skill. With no
 * topic it prints the overview and the topic list.
 */
export function guideText(skill: string, topic?: string): string {
  const document = parseSkill(skill)
  if (topic === undefined) {
    return `${document.intro}\n\nTopics (pickle guide <topic>):\n${topicList()}\n`
  }
  const selected = guideTopics.find(({ name }) => name === topic)
  if (!selected) {
    throw new Error(
      `Unknown guide topic "${topic}". Topics: ${guideTopics.map(({ name }) => name).join(', ')}.`,
    )
  }
  const sections = [...selected.sections, alwaysPrinted].map((key) => {
    const section = document.sections.get(key)
    if (!section) throw new Error(`The agent skill has no section "${key}".`)
    return section
  })
  return `${sections.join('\n\n')}\n`
}

export async function runGuideCommand(input: {
  topic?: string
}): Promise<number> {
  process.stdout.write(guideText(await readSkill(), input.topic))
  return 0
}

import { join } from 'node:path'

/**
 * The Pickle Spec agent skill ships inside this package. It is the single
 * owner of agent guidance: `pickle init --agent` installs it and
 * `pickle guide` prints its sections.
 */
const skillName = 'pickle-spec'
const skillUrl = new URL(`../../skills/${skillName}/SKILL.md`, import.meta.url)

export async function readSkill(): Promise<string> {
  return Bun.file(skillUrl).text()
}

/** Where a client's skills folder keeps the skill, such as `.claude/skills/pickle-spec/SKILL.md`. */
export function skillInstallPath(skillsDirectory: string): string {
  return join(skillsDirectory, skillName, 'SKILL.md')
}

export interface SkillDocument {
  /** Text between the frontmatter and the first `##` section. */
  intro: string
  /** `##` sections keyed by their number (`1`, `2`, …) or their title. */
  sections: Map<string, string>
}

function withoutFrontmatter(text: string): string {
  const match = /^---\n[\s\S]*?\n---\n/.exec(text)
  return match ? text.slice(match[0].length) : text
}

function sectionKey(heading: string): string {
  const title = heading.replace(/^##\s+/, '')
  return /^(\d+)\./.exec(title)?.[1] ?? title.trim()
}

/** Splits the skill into its numbered `##` sections. */
export function parseSkill(text: string): SkillDocument {
  const body = withoutFrontmatter(text)
  const parts = body.split(/^(?=## )/m)
  const intro = parts[0]?.startsWith('## ') ? '' : (parts.shift() ?? '')
  const sections = new Map<string, string>()
  for (const part of parts) {
    const heading = part.slice(0, part.indexOf('\n'))
    sections.set(sectionKey(heading), part.trimEnd())
  }
  return { intro: intro.trim(), sections }
}

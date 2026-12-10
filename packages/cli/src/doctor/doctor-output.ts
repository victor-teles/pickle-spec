import { createColors } from 'picocolors'
import type { ProjectEnvironmentReport } from './project-environment'
import {
  type PackageManager,
  type UpdateCheck,
  upgradeCommand,
  upgradeNotesUrl,
} from './version-check'

type Colors = ReturnType<typeof createColors>

export interface DoctorReport extends ProjectEnvironmentReport {
  /** Why configuration, extensions, or Specifications failed validation. */
  projectFilesError?: string
  /** Improvements that are not problems; they never change the exit code. */
  suggestions?: readonly DoctorSuggestion[]
}

export interface DoctorSuggestion {
  title: string
  detail: string
}

/** Facts about the running CLI, read without any network request. */
export interface DoctorRuntime {
  cliVersion: string
  bunVersion: string
  platform: string
  arch: string
}

/** What `pickle doctor` prints above the project checks. */
export interface DoctorAbout {
  runtime: DoctorRuntime
  /** Present only when the user passed `--check-updates`. */
  update?: UpdateCheck
  packageManager: PackageManager
}

export interface DoctorReportOptions {
  color: boolean
  verbose: boolean
  about?: DoctorAbout
}

export type DoctorCheck =
  | {
      kind: 'passed'
      title: string
      detail: string
      profileIds?: readonly string[]
      /** Shown without `--verbose`: the user asked for this check. */
      requested?: boolean
    }
  | {
      kind: 'failed'
      title: string
      detail: string
      advice: readonly string[]
      profileIds: readonly string[]
    }
  | {
      kind: 'skipped'
      title: string
      detail: string
    }

const diagnosticTitles = new Map(
  Object.entries({
    'web.model-credential': 'Model API key',
    'web.model-check': 'Model check',
    'web.application': 'Application URL',
    'web.local-browser': 'Local browser',
    'web.browserbase': 'Browserbase configuration',
    'web.cdp': 'CDP configuration',
    'web.browser-provider': 'Browser provider',
    'mobile.android-emulator': 'Android Emulator',
    'mobile.ios-simulator': 'iOS Simulator',
  }),
)

/** Checks that run only on request; their results always print. */
const requestedChecks = new Set(['web.model-check'])

function checkWord(count: number): string {
  return count === 1 ? 'check' : 'checks'
}

function issueWord(count: number): string {
  return count === 1 ? 'issue' : 'issues'
}

function profileLabel(profileIds: readonly string[]): string {
  const label = profileIds.length === 1 ? 'profile' : 'profiles'
  return `[${label}: ${profileIds.join(', ')}]`
}

function diagnosticTitle(id: string): string {
  return diagnosticTitles.get(id) ?? id
}

function projectFilesCheck(report: DoctorReport): DoctorCheck {
  if (!report.projectFilesError) {
    return {
      kind: 'passed',
      title: 'Project files',
      detail: 'Configuration, extensions, and Specifications are valid.',
    }
  }
  return {
    kind: 'failed',
    title: 'Project files',
    detail: report.projectFilesError,
    advice: ['Correct the file named above, then run pickle doctor again.'],
    profileIds: [],
  }
}

export function doctorChecks(report: DoctorReport): DoctorCheck[] {
  const checks: DoctorCheck[] = [projectFilesCheck(report)]
  for (const item of report.diagnostics) {
    const title = diagnosticTitle(item.diagnostic.id)
    if (item.diagnostic.kind === 'ready') {
      checks.push({
        kind: 'passed',
        title,
        detail: item.diagnostic.message,
        profileIds: item.profileIds,
        requested: requestedChecks.has(item.diagnostic.id),
      })
    } else {
      checks.push({
        kind: 'failed',
        title,
        detail: item.diagnostic.message,
        advice: item.diagnostic.remediation.map(({ summary }) => summary),
        profileIds: item.profileIds,
      })
    }
  }
  for (const profileId of report.uncheckedProfileIds) {
    checks.push({
      kind: 'skipped',
      title: `Profile "${profileId}"`,
      detail:
        'Automatic environment checks are not available for this profile.',
    })
  }
  return checks
}

function summaryLines(
  checks: readonly DoctorCheck[],
  options: DoctorReportOptions,
): string[] {
  const passed = checks.filter(({ kind }) => kind === 'passed').length
  const failed = checks.filter(({ kind }) => kind === 'failed').length
  const skipped = checks.filter(({ kind }) => kind === 'skipped').length
  const checked = passed + failed
  const lines = [
    failed > 0
      ? `${passed}/${checked} ${checkWord(checked)} passed. ${failed} ${checkWord(failed)} failed. Possible ${issueWord(failed)} detected:`
      : `${passed}/${checked} ${checkWord(checked)} passed. No issues detected.`,
  ]
  if (skipped > 0) {
    lines.push(
      `${skipped} automatic ${checkWord(skipped)} skipped because no probe is available.`,
    )
  }
  if (!options.verbose && passed > 0) {
    lines.push('Use the --verbose flag to see details about passed checks.')
  }
  return lines
}

function checkLines(
  check: DoctorCheck,
  options: DoctorReportOptions,
  colors: Colors,
): string[] {
  if (check.kind === 'passed') {
    if (!options.verbose && !check.requested) return []
    const profiles = check.profileIds
      ? ` ${profileLabel(check.profileIds)}`
      : ''
    return [
      `${colors.green('✔')} ${check.title}${profiles}`,
      `  ${check.detail}`,
    ]
  }
  if (check.kind === 'skipped') {
    return [`${colors.yellow('○')} ${check.title}`, `  ${check.detail}`]
  }
  const profiles = check.profileIds.length
    ? ` ${profileLabel(check.profileIds)}`
    : ''
  const lines = [
    `${colors.red('✖')} ${check.title}${profiles}`,
    `  ${check.detail}`,
    colors.yellow('Advice:'),
  ]
  for (const advice of check.advice) lines.push(`  ${advice}`)
  return lines
}

function updateLines(
  update: UpdateCheck,
  packageManager: PackageManager,
  colors: Colors,
): string[] {
  if (update.kind === 'unavailable') {
    return [
      `${colors.yellow('○')} Update check skipped`,
      `  Could not check for a newer release: ${update.reason}.`,
    ]
  }
  if (update.kind === 'outdated') {
    return [
      `${colors.yellow('!')} Pickle Spec CLI ${update.latest} is available (installed ${update.installed}).`,
      colors.yellow('Advice:'),
      `  Upgrade: ${upgradeCommand(packageManager, update.latest)}`,
      `  Read the Upgrading notes of each newer release first: ${upgradeNotesUrl}`,
    ]
  }
  const status =
    update.kind === 'ahead'
      ? `${update.installed} is newer than the latest release (${update.latest})`
      : `is up to date (latest release ${update.latest})`
  return [`${colors.green('✔')} Pickle Spec CLI ${status}.`]
}

function aboutLines(about: DoctorAbout, colors: Colors): string[] {
  const { runtime } = about
  const lines = [
    `Pickle Spec CLI ${runtime.cliVersion} · Bun ${runtime.bunVersion} · ${runtime.platform} ${runtime.arch}`,
  ]
  if (about.update) {
    lines.push(...updateLines(about.update, about.packageManager, colors))
  }
  return [...lines, '']
}

function suggestionLines(
  suggestions: readonly DoctorSuggestion[],
  colors: Colors,
): string[] {
  return suggestions.flatMap((suggestion) => [
    `${colors.yellow('!')} ${suggestion.title}`,
    `  ${suggestion.detail}`,
  ])
}

export function formatDoctorReport(
  report: DoctorReport,
  options: DoctorReportOptions = { color: false, verbose: false },
): string[] {
  const checks = doctorChecks(report)
  const colors = createColors(options.color)
  const details = [
    ...checks.flatMap((check) => checkLines(check, options, colors)),
    ...suggestionLines(report.suggestions ?? [], colors),
  ]
  return [
    ...(options.about ? aboutLines(options.about, colors) : []),
    ...summaryLines(checks, options),
    ...(details.length ? ['', ...details] : []),
  ]
}

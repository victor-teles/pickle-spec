import type { DoctorCommandInput } from '../command-inputs'
import { loadConfig, type PickleConfig } from '../configuration/config'
import { checkProject } from '../configuration/project'
import { terminalReporterCapabilities } from '../run/run-reporter'
import { errorMessage } from '../terminal/command-error'
import {
  createTerminalProgress,
  type TerminalProgress,
} from '../terminal/progress'
import { type DoctorReport, formatDoctorReport } from './doctor-output'
import {
  diagnoseProjectEnvironment,
  type ProfileEnvironmentDiagnostic,
  type ProjectEnvironmentReport,
} from './project-environment'
import { diagnoseProjectSetup } from './setup-checks'

interface DoctorDependencies {
  cwd: string
  check(input: {
    cwd: string
    configPath?: string
    extensionsPath?: string
  }): Promise<void>
  load(configPath: string | undefined, cwd: string): Promise<PickleConfig>
  diagnose(config: PickleConfig): Promise<ProjectEnvironmentReport>
  setup(config: PickleConfig): Promise<ProfileEnvironmentDiagnostic[]>
  color: boolean
  progress: TerminalProgress
  report(message: string): void
}

const terminalCapabilities = terminalReporterCapabilities(
  process.stdout.isTTY,
  process.stdout.columns,
  process.env.NO_COLOR,
  process.env.TERM,
)
const progressTerminalCapabilities = terminalReporterCapabilities(
  process.stderr.isTTY,
  process.stderr.columns,
  process.env.NO_COLOR,
  process.env.TERM,
)

const defaultDependencies: DoctorDependencies = {
  cwd: process.cwd(),
  check: checkProject,
  load: loadConfig,
  diagnose: diagnoseProjectEnvironment,
  setup: (config) => diagnoseProjectSetup(config),
  color: terminalCapabilities.color ?? false,
  progress: createTerminalProgress({
    color: progressTerminalCapabilities.color ?? false,
    enabled:
      (progressTerminalCapabilities.interactive ?? false) &&
      (process.stderr.columns ?? 0) > 0,
  }),
  report: console.log,
}

async function diagnoseConfig(
  config: PickleConfig,
  dependencies: Pick<DoctorDependencies, 'diagnose' | 'setup'>,
): Promise<ProjectEnvironmentReport> {
  const [setup, environment] = await Promise.all([
    dependencies.setup(config),
    dependencies.diagnose(config),
  ])
  return {
    ...environment,
    ready:
      environment.ready &&
      setup.every(({ diagnostic }) => diagnostic.kind === 'ready'),
    diagnostics: [...setup, ...environment.diagnostics],
  }
}

export type DoctorCollectionDependencies = Pick<
  DoctorDependencies,
  'cwd' | 'check' | 'load' | 'diagnose' | 'setup' | 'progress'
>

/**
 * Collects every setup problem at once: invalid project files do not prevent
 * the environment, model key, and application checks from running.
 */
export async function collectDoctorReport(
  input: Omit<DoctorCommandInput, 'verbose'>,
  dependencies: DoctorCollectionDependencies = defaultDependencies,
): Promise<DoctorReport> {
  let report: DoctorReport = {
    ready: true,
    diagnostics: [],
    uncheckedProfileIds: [],
  }
  dependencies.progress.start('Checking project files')
  try {
    try {
      await dependencies.check({
        cwd: dependencies.cwd,
        configPath: input.configPath,
        extensionsPath: input.extensionsPath,
      })
    } catch (error) {
      report.projectFilesError = errorMessage(error)
    }
    let config: PickleConfig | undefined
    try {
      config = await dependencies.load(input.configPath, dependencies.cwd)
    } catch (error) {
      report.projectFilesError ??= errorMessage(error)
    }
    if (config) {
      dependencies.progress.update('Checking configured environments')
      report = {
        ...(await diagnoseConfig(config, dependencies)),
        projectFilesError: report.projectFilesError,
      }
    }
  } finally {
    dependencies.progress.stop()
  }
  return report
}

export async function runDoctorCommand(
  input: DoctorCommandInput,
  dependencies: DoctorDependencies = defaultDependencies,
): Promise<number> {
  const report = await collectDoctorReport(input, dependencies)
  for (const line of formatDoctorReport(report, {
    color: dependencies.color,
    verbose: input.verbose,
  })) {
    dependencies.report(line)
  }
  return report.ready && !report.projectFilesError ? 0 : 2
}

export { doctorChecks, formatDoctorReport } from './doctor-output'

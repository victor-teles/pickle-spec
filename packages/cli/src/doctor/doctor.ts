import cliPackage from '../../package.json' with { type: 'json' }
import type { DoctorCommandInput } from '../command-inputs'
import {
  browserProviderId,
  type BrowserProviderRegistry,
  builtInBrowserProviderIds,
} from '@pickle-spec/web'
import {
  loadConfig,
  type PickleConfig,
  webProfileOptions,
} from '../configuration/config'
import { checkProject } from '../configuration/project'
import { browserProviderRegistry } from '../extensions/browser-providers'
import { loadExtensions } from '../run/project-run/inputs'
import { terminalReporterCapabilities } from '../run/run-reporter'
import { errorMessage } from '../terminal/command-error'
import {
  createTerminalProgress,
  type TerminalProgress,
} from '../terminal/progress'
import {
  type DoctorReport,
  type DoctorRuntime,
  type DoctorSuggestion,
  formatDoctorReport,
} from './doctor-output'
import {
  diagnoseProjectEnvironment,
  type ProfileEnvironmentDiagnostic,
  type ProjectEnvironmentReport,
} from './project-environment'
import { modelCheckCost } from '@pickle-spec/web'
import { projectSecretHandleNames } from '../configuration/secrets'
import {
  defaultModelCheckDependencies,
  diagnoseModelAccess,
} from './model-check'
import { diagnoseProjectSetup } from './setup-checks'
import {
  checkForUpdate,
  configuredRegistry,
  detectPackageManager,
  type PackageManager,
  type UpdateCheck,
} from './version-check'

interface DoctorDependencies {
  cwd: string
  check(input: {
    cwd: string
    configPath?: string
    extensionsPath?: string
  }): Promise<void>
  load(configPath: string | undefined, cwd: string): Promise<PickleConfig>
  diagnose(
    config: PickleConfig,
    options?: { browserProviders?: BrowserProviderRegistry },
  ): Promise<ProjectEnvironmentReport>
  setup(config: PickleConfig): Promise<ProfileEnvironmentDiagnostic[]>
  color: boolean
  progress: TerminalProgress
  report(message: string): void
  runtime: DoctorRuntime
  /** The npm registry lookup; runs only with `--check-updates`. */
  checkForUpdate(installed: string): Promise<UpdateCheck>
  packageManager(cwd: string): Promise<PackageManager>
  /** Real model requests; runs only with `--check-model`. */
  checkModels(config: PickleConfig): Promise<ProfileEnvironmentDiagnostic[]>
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
  runtime: {
    cliVersion: cliPackage.version,
    bunVersion: Bun.version,
    platform: process.platform,
    arch: process.arch,
  },
  checkForUpdate: (installed) =>
    checkForUpdate({
      installed,
      fetch,
      registry: configuredRegistry(Bun.env),
    }),
  packageManager: detectPackageManager,
  checkModels: (config) =>
    diagnoseModelAccess(
      config,
      defaultModelCheckDependencies((loaded) =>
        projectSecretHandleNames(loaded, process.cwd()),
      ),
    ),
}

function usesCustomBrowserProvider(config: PickleConfig): boolean {
  return webProfileOptions(config).some(({ web }) => {
    const id = browserProviderId(web.browser)
    return !builtInBrowserProviderIds.some((builtIn) => builtIn === id)
  })
}

/**
 * Loads `pickle.extensions.ts` only when a web profile selects a custom
 * browser provider, so other projects run no extension code in doctor.
 */
async function doctorBrowserProviders(
  config: PickleConfig,
  extensionsPath: string | undefined,
  cwd: string,
): Promise<BrowserProviderRegistry | undefined> {
  if (!usesCustomBrowserProvider(config)) return undefined
  return browserProviderRegistry(
    await loadExtensions(extensionsPath, cwd),
    config,
  )
}

async function diagnoseConfig(
  config: PickleConfig,
  dependencies: Pick<DoctorDependencies, 'diagnose' | 'setup'>,
  checkModels: DoctorCollectionOptions['checkModels'],
  browserProviders: BrowserProviderRegistry | undefined,
): Promise<ProjectEnvironmentReport> {
  const [setup, environment, models] = await Promise.all([
    dependencies.setup(config),
    browserProviders
      ? dependencies.diagnose(config, { browserProviders })
      : dependencies.diagnose(config),
    checkModels ? checkModels(config) : [],
  ])
  const checks = [...setup, ...models]
  return {
    ...environment,
    ready:
      environment.ready &&
      checks.every(({ diagnostic }) => diagnostic.kind === 'ready'),
    diagnostics: [...checks, ...environment.diagnostics],
  }
}

function configurationSuggestions(config: PickleConfig): DoctorSuggestion[] {
  if (config.projectId) return []
  return [
    {
      title: 'Execution cache is kept per checkout',
      detail:
        'Add a unique "projectId" to the configuration so other checkouts and CI replay the same entries from .pickle/cache. Never copy a projectId between applications.',
    },
  ]
}

export interface DoctorCollectionOptions {
  /** Real model requests; pass only when the user asked for them. */
  checkModels?: DoctorDependencies['checkModels']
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
  input: Omit<DoctorCommandInput, 'verbose' | 'checkUpdates' | 'checkModel'>,
  dependencies: DoctorCollectionDependencies = defaultDependencies,
  options: DoctorCollectionOptions = {},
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
      let browserProviders: BrowserProviderRegistry | undefined
      try {
        browserProviders = await doctorBrowserProviders(
          config,
          input.extensionsPath,
          dependencies.cwd,
        )
      } catch (error) {
        report.projectFilesError ??= errorMessage(error)
      }
      dependencies.progress.update('Checking configured environments')
      report = {
        ...(await diagnoseConfig(
          config,
          dependencies,
          options.checkModels,
          browserProviders,
        )),
        projectFilesError: report.projectFilesError,
        suggestions: configurationSuggestions(config),
      }
    }
  } finally {
    dependencies.progress.stop()
  }
  return report
}

/**
 * Runs the project checks and, with `--check-updates`, the registry lookup in
 * parallel. The update result never changes the exit code.
 */
export async function runDoctorCommand(
  input: DoctorCommandInput,
  dependencies: DoctorDependencies = defaultDependencies,
): Promise<number> {
  const { runtime } = dependencies
  const pendingUpdate = input.checkUpdates
    ? dependencies.checkForUpdate(runtime.cliVersion)
    : undefined
  if (input.checkModel) {
    // Disclose the cost before any model request is sent.
    dependencies.report(`Model check: ${modelCheckCost}`)
  }
  const report = await collectDoctorReport(input, dependencies, {
    checkModels: input.checkModel ? dependencies.checkModels : undefined,
  })
  const update = await pendingUpdate
  const packageManager =
    update?.kind === 'outdated'
      ? await dependencies.packageManager(dependencies.cwd)
      : 'npm'
  for (const line of formatDoctorReport(report, {
    color: dependencies.color,
    verbose: input.verbose,
    about: { runtime, update, packageManager },
  })) {
    dependencies.report(line)
  }
  return report.ready && !report.projectFilesError ? 0 : 2
}

export { doctorChecks, formatDoctorReport } from './doctor-output'

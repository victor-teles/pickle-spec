import { relative, resolve } from 'node:path'
import { validateProjectRunConfiguration } from '@pickle-spec/runner'
import {
  formatMigrationPreview,
  parseSpecification,
  planSpecificationMigration,
  type SpecificationSourceFile,
  validateSpecificationMetadata,
} from '@pickle-spec/spec'
import prompts from 'prompts'
import { validateExtensions } from '../extensions/extension-validation'
import {
  resolveConfigFile,
  defaultExtensionsFile,
  defaultSpecificationGlob,
  hasBuiltInExecutionTarget,
  loadConfig,
  type PickleConfig,
  runConfigurationFrom,
  migrateLegacyWebConfiguration,
  usesLegacyWebConfiguration,
} from './config'
import { validateProjectSessions } from './project-sessions'

interface ProjectCommandOptions {
  cwd?: string
  configPath?: string
  extensionsPath?: string
  yes?: boolean
  report?: (message: string) => void
}

async function discoverSpecificationPaths(
  config: PickleConfig,
  cwd: string,
): Promise<string[]> {
  const patterns = config.specifications ?? defaultSpecificationGlob
  const specificationPaths = new Set<string>()
  for (const pattern of Array.isArray(patterns) ? patterns : [patterns]) {
    let found = false
    for await (const path of new Bun.Glob(pattern).scan({
      cwd,
      onlyFiles: true,
    })) {
      found = true
      specificationPaths.add(resolve(cwd, path))
    }
    if (!found) {
      throw new Error(
        `Specification path ${JSON.stringify(pattern)} matches no files. Add a Specification or correct specifications in the configuration.`,
      )
    }
  }
  return [...specificationPaths].toSorted()
}

async function readSpecificationFiles(
  config: PickleConfig,
  cwd: string,
): Promise<SpecificationSourceFile[]> {
  const files: SpecificationSourceFile[] = []
  for (const path of await discoverSpecificationPaths(config, cwd)) {
    const uri = relative(cwd, path)
    const source = await Bun.file(path).text()
    try {
      parseSpecification({ source, uri, language: config.language })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        `Invalid Specification ${uri}: ${reason}. ` +
          'Correct the Specification and run pickle check again.',
        { cause: error },
      )
    }
    files.push({ uri, source })
  }
  return files
}

async function migrationConfirmed(
  options: ProjectCommandOptions,
  report: (message: string) => void,
): Promise<boolean> {
  if (options.yes) return true
  if (!process.stdin.isTTY) {
    report(
      'No files were changed. Re-run pickle migrate --yes after reviewing the preview.',
    )
    return false
  }
  const answer = await prompts({
    type: 'confirm',
    name: 'confirmed',
    message: 'Apply these changes?',
    initial: false,
  })
  if (answer.confirmed === true) return true
  report('No files were changed')
  return false
}

async function writeMigration(
  cwd: string,
  files: readonly { uri: string; source: string; nextSource: string }[],
): Promise<number> {
  let updated = 0
  for (const file of files) {
    if (file.source === file.nextSource) continue
    await Bun.write(resolve(cwd, file.uri), file.nextSource)
    updated++
  }
  return updated
}

export async function migrateProject(
  options: ProjectCommandOptions = {},
): Promise<void> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const configPath = resolve(
    cwd,
    await resolveConfigFile(cwd, options.configPath),
  )
  const report = options.report ?? console.log
  if (!(await Bun.file(configPath).exists())) {
    throw new Error(
      `Configuration file not found: ${relative(cwd, configPath)}. Run pickle init or pass --config <path>.`,
    )
  }

  const config = await loadConfig(configPath, cwd)
  const configFile = relative(cwd, configPath)
  const legacyWeb = await usesLegacyWebConfiguration(configPath)
  const files = await readSpecificationFiles(config, cwd)
  const plan = planSpecificationMigration(files, config.language)
  report(formatMigrationPreview(plan))
  if (legacyWeb) {
    report(
      `${configFile}\n  move top-level web to executionTargetProfiles.web\n`,
    )
  }
  if (plan.changes.length === 0 && !legacyWeb) return
  if (!(await migrationConfirmed(options, report))) return
  if (legacyWeb) {
    await migrateLegacyWebConfiguration(configPath, cwd)
    report(`Updated ${configFile}`)
  }
  if (plan.changes.length === 0) return
  const updated = await writeMigration(cwd, plan.files)
  report(`Updated ${updated} Specification file(s)`)
}

export async function checkProject(
  options: ProjectCommandOptions = {},
): Promise<void> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const configPath = resolve(
    cwd,
    await resolveConfigFile(cwd, options.configPath),
  )
  const extensionsPath = resolve(
    cwd,
    options.extensionsPath ?? defaultExtensionsFile,
  )
  if (!(await Bun.file(configPath).exists())) {
    throw new Error(
      `Configuration file not found: ${relative(cwd, configPath)}. Run pickle init or pass --config <path>.`,
    )
  }
  const extensionsExists = await Bun.file(extensionsPath).exists()
  if (options.extensionsPath && !extensionsExists) {
    throw new Error(
      `Extensions file not found: ${relative(cwd, extensionsPath)}. Run pickle init or pass --extensions <path>.`,
    )
  }

  const config = await loadConfig(configPath, cwd)
  const adapterAvailable = extensionsExists
    ? validateExtensions(extensionsPath).adapterAvailable
    : false
  validateProjectRunConfiguration(runConfigurationFrom(config), {
    adapterAvailable,
    fallbackAdapterAvailable: hasBuiltInExecutionTarget(config),
  })
  const files = await readSpecificationFiles(config, cwd)
  validateSpecificationMetadata(files, config.language)
  const warnings = validateProjectSessions(
    files.map((file) =>
      parseSpecification({ ...file, language: config.language }),
    ),
    config,
  )
  for (const warning of warnings) options.report?.(`Warning: ${warning}`)
  options.report?.(
    `Project is valid (${relative(cwd, configPath)}${extensionsExists ? `, ${relative(cwd, extensionsPath)}` : ''})`,
  )
}

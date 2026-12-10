import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { ConfigValue } from '../../src/configuration/config-changes'
import type { PickleConfig } from '../../src/configuration/config'

/** The configuration file name test projects use. */
export const configFileName = 'pickle.config.ts'

/** Configuration written by a test: valid settings or deliberately invalid data. */
export type TestConfig = PickleConfig | ConfigValue

const configModuleSchema = z.object({
  default: z.record(z.string(), z.json()),
})

/** A `pickle.config.ts` module whose default export is `config`. */
export function configModule(config: TestConfig): string {
  return `export default ${JSON.stringify(config, null, 2)}\n`
}

/** Writes `config` as the project's `pickle.config.ts` and returns its path. */
export async function writeConfigFile(
  root: string,
  config: TestConfig,
): Promise<string> {
  const path = join(root, configFileName)
  await Bun.write(path, configModule(config))
  return path
}

/** Runs a configuration module again and returns its default export. */
export async function readConfigFile(path: string) {
  const resolved = await realpath(path)
  delete require.cache[resolved]
  return configModuleSchema.parse(await import(resolved)).default
}

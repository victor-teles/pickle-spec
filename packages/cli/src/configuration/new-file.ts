import { dirname, resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

/**
 * Writes a project file only when it does not exist yet, and reports either
 * outcome. Setup commands never overwrite a file the user already has.
 */
export async function writeNewFile(
  cwd: string,
  path: string,
  contents: string,
  report: (message: string) => void,
): Promise<boolean> {
  const target = resolve(cwd, path)
  const file = Bun.file(target)
  if (await file.exists()) {
    report(`Skipped ${path}: file already exists`)
    return false
  }
  await mkdir(dirname(target), { recursive: true })
  await Bun.write(file, contents)
  report(`Created ${path}`)
  return true
}

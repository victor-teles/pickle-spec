import { realpath, rename, rm, mkdir } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

function inside(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}${sep}`)
}

/**
 * Resolves a project-relative path and refuses one that leaves the project,
 * including through `..` segments or an absolute path.
 */
export function projectFilePath(projectRoot: string, path: string): string {
  const root = resolve(projectRoot)
  const resolved = resolve(root, path)
  if (isAbsolute(path) || !inside(resolved, root) || resolved === root) {
    throw new Error(`${JSON.stringify(path)} is outside the project`)
  }
  return resolved
}

async function nearestExistingDirectory(path: string): Promise<string> {
  let current = path
  for (;;) {
    try {
      return await realpath(current)
    } catch {
      const parent = dirname(current)
      if (parent === current)
        throw new Error(`No existing directory for ${path}`)
      current = parent
    }
  }
}

/**
 * Refuses a destination whose existing parent directories resolve, through a
 * symbolic link, outside the project.
 */
export async function assertPhysicallyInsideProject(
  projectRoot: string,
  path: string,
): Promise<void> {
  const root = await realpath(resolve(projectRoot))
  const directory = await nearestExistingDirectory(dirname(path))
  if (!inside(directory, root)) {
    throw new Error(
      `${relative(projectRoot, path)} resolves outside the project through a symbolic link`,
    )
  }
}

/** Writes a project file atomically: a temporary file in the same directory, then rename. */
export async function writeProjectFile(
  projectRoot: string,
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  const destination = projectFilePath(projectRoot, path)
  await assertPhysicallyInsideProject(projectRoot, destination)
  await mkdir(dirname(destination), { recursive: true })
  await assertPhysicallyInsideProject(projectRoot, destination)
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`
  try {
    await Bun.write(temporary, bytes)
    await rename(temporary, destination)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

import { link, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveLocalProjectStorage } from '@pickle-spec/runner'
import { z } from 'zod'

const lockFileName = 'exploration.lock'
const lockSchema = z.object({
  pid: z.number().int().positive(),
  token: z.string().min(1),
})
const errorCodeSchema = z.object({ code: z.string().optional() })

type LockOwner = z.infer<typeof lockSchema>

export interface ExplorationLock {
  release(): Promise<void>
}

function lockPath(root: string): string {
  return join(resolveLocalProjectStorage(root).projectDirectory, lockFileName)
}

function liveProcess(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCodeSchema.safeParse(error).data?.code !== 'ESRCH'
  }
}

async function readOwner(path: string): Promise<LockOwner | undefined> {
  try {
    return lockSchema.safeParse(await Bun.file(path).json()).data
  } catch {
    return undefined
  }
}

/**
 * Claims the project's exploration slot so only one exploration started from
 * Studio or MCP runs at a time, across processes. The claim names its process;
 * a claim whose process is gone is stale and replaced. Returns undefined when
 * a live process holds it.
 */
export async function acquireExplorationLock(
  root: string,
): Promise<ExplorationLock | undefined> {
  const path = lockPath(root)
  await mkdir(join(path, '..'), { recursive: true })
  const owner: LockOwner = { pid: process.pid, token: crypto.randomUUID() }
  const candidate = `${path}.${owner.token}`
  await Bun.write(candidate, `${JSON.stringify(owner)}\n`)
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await link(candidate, path)
        return {
          async release() {
            const current = await readOwner(path)
            if (current?.token === owner.token) await rm(path, { force: true })
          },
        }
      } catch (error) {
        if (errorCodeSchema.safeParse(error).data?.code !== 'EEXIST') {
          throw error
        }
        const current = await readOwner(path)
        if (current && liveProcess(current.pid)) return undefined
        await rm(path, { force: true })
      }
    }
    return undefined
  } finally {
    await rm(candidate, { force: true })
  }
}

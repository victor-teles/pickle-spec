import { afterEach, describe, expect, test, vi } from 'vitest'
import type { ServerRuntime } from '../../../src/server/server'
import { serviceExports, startServices } from '../../../src/server/services'

interface SpawnRecord {
  command: string[]
  cwd: string
  env?: Record<string, string | undefined>
}

/** Records spawns; a port is ready unless `readyPorts` leaves it out. */
function fakeRuntime(
  spawned: SpawnRecord[],
  readyPorts?: ReadonlySet<number>,
): ServerRuntime {
  let pid = 100
  return {
    fetch: async () => new Response(null, { status: 200 }),
    probePort: async (port) => readyPorts?.has(port) ?? true,
    sleep: async () => {},
    spawn(command, options) {
      spawned.push({ command, cwd: options.cwd, env: options.env })
      return {
        pid: ++pid,
        stdout: new ReadableStream(),
        stderr: new ReadableStream(),
        kill() {},
      }
    },
  }
}

/** Process groups that the services stop, by leader pid. */
function stoppedGroups(): number[] {
  const stopped: number[] = []
  vi.spyOn(process, 'kill').mockImplementation((pid) => {
    stopped.push(Math.abs(pid))
    return true
  })
  return stopped
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('services', () => {
  test('start in order, pass earlier exports on, and stop in reverse order', async () => {
    const spawned: SpawnRecord[] = []
    const stopped = stoppedGroups()
    const services = await startServices(
      {
        root: '/project',
        resolveEnv: (env) => ({ ...env }),
        services: {
          db: {
            command: 'bun db.ts',
            port: 5432,
            exports: { DATABASE_URL: 'postgres://localhost:{port}/app' },
          },
          mail: {
            command: 'bun mail.ts',
            cwd: 'tools',
            url: 'http://localhost:8025',
            env: { MAIL_MODE: 'test' },
            exports: { MAIL_URL: '{url}', MAIL_PORT: '{port}' },
          },
        },
      },
      { runtime: fakeRuntime(spawned) },
    )

    expect(spawned.map(({ cwd }) => cwd)).toEqual([
      '/project',
      '/project/tools',
    ])
    expect(spawned[1]?.env).toMatchObject({
      DATABASE_URL: 'postgres://localhost:5432/app',
      MAIL_MODE: 'test',
    })
    expect(services.environment).toEqual({
      DATABASE_URL: 'postgres://localhost:5432/app',
      MAIL_URL: 'http://localhost:8025',
      MAIL_PORT: '8025',
    })

    await services.stop()
    expect(stopped).toEqual([102, 101])
  })

  test('a service that never becomes ready fails with its name and stops the started ones', async () => {
    const stopped = stoppedGroups()
    await expect(
      startServices(
        {
          root: '/project',
          resolveEnv: (env) => ({ ...env }),
          services: {
            db: { command: 'bun db.ts', port: 5432 },
            cache: {
              command: 'bun cache.ts',
              port: 6379,
              startupTimeoutMs: 1,
              pollIntervalMs: 1,
            },
          },
        },
        { runtime: fakeRuntime([], new Set([5432])) },
      ),
    ).rejects.toThrow(
      'Service "cache" failed to start within 1ms. Command: "bun cache.ts", Port: 6379',
    )
    expect(stopped).toEqual([102, 101])
  })

  test('reuses a service that already passes readiness under --reuse-server', async () => {
    const spawned: SpawnRecord[] = []
    const services = await startServices(
      {
        root: '/project',
        resolveEnv: (env) => ({ ...env }),
        reuseExisting: true,
        services: {
          mail: {
            command: 'bun mail.ts',
            url: 'http://localhost:8025',
            exports: { MAIL_URL: '{url}' },
          },
        },
      },
      { runtime: fakeRuntime(spawned) },
    )

    expect(spawned).toEqual([])
    expect(services.environment).toEqual({ MAIL_URL: 'http://localhost:8025' })
  })

  test('expands {port} from the URL when no port is configured', () => {
    expect(
      serviceExports({
        command: 'x',
        url: 'https://mail.test',
        exports: { PORT: '{port}', URL: '{url}/api' },
      }),
    ).toEqual({ PORT: '443', URL: 'https://mail.test/api' })
  })
})

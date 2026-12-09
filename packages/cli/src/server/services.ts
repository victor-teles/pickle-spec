import { resolve } from 'node:path'
import type { ServiceConfig } from '../configuration/services-config'
import {
  type ApplicationOutputLine,
  type ManagedProcess,
  type ManagedProcessSpec,
  type ProcessReadiness,
  type StartServerOptions,
  startManagedProcess,
} from './server'

export interface StartServicesInput {
  services: Readonly<Record<string, ServiceConfig>> | undefined
  /** Project root; service `cwd` values are relative to it. */
  root: string
  /** Replaces `<secret:NAME>` handles in `env` values with resolved values. */
  resolveEnv: (env: Readonly<Record<string, string>>) => Record<string, string>
  /** Output capture, shared with the application server. */
  output?: ManagedProcessSpec['output']
  /** `--reuse-server`: reuse every service that already passes readiness. */
  reuseExisting?: boolean
}

export interface ManagedServices {
  /** Every service export, for the server and hooks. */
  environment: Record<string, string>
  /** Stops started services in reverse start order. */
  stop(): Promise<void>
}

function readiness(service: ServiceConfig): ProcessReadiness {
  if (service.url) {
    return {
      kind: 'http',
      url: service.url,
      readinessPath: service.readinessPath,
    }
  }
  // The schema requires url or port.
  return { kind: 'tcp', port: service.port ?? 0 }
}

function servicePort(service: ServiceConfig): string {
  if (service.port !== undefined) return String(service.port)
  if (!service.url) return ''
  const url = new URL(service.url)
  if (url.port) return url.port
  return url.protocol === 'https:' ? '443' : '80'
}

/** Expands `{url}` and `{port}` in a service's exports. */
export function serviceExports(service: ServiceConfig): Record<string, string> {
  const port = servicePort(service)
  return Object.fromEntries(
    Object.entries(service.exports ?? {}).map(([name, value]) => [
      name,
      value.replaceAll('{url}', service.url ?? '').replaceAll('{port}', port),
    ]),
  )
}

async function stopAll(started: readonly ManagedProcess[]): Promise<void> {
  for (const service of started.toReversed()) {
    service.stop()
    await Promise.race([
      service.outputComplete.catch(() => {}),
      Bun.sleep(1_000),
    ])
  }
}

/**
 * Starts services in declaration order. Each service sees the exports of the
 * services before it. A service that is not ready in time stops the ones
 * already started and fails with its name.
 */
export async function startServices(
  input: StartServicesInput,
  options: StartServerOptions = {},
): Promise<ManagedServices> {
  const environment: Record<string, string> = {}
  const started: ManagedProcess[] = []
  try {
    for (const [name, service] of Object.entries(input.services ?? {})) {
      const prefix = `[${name}] `
      const managed = await startManagedProcess(
        {
          label: `Service "${name}"`,
          command: service.command,
          cwd: resolve(input.root, service.cwd ?? '.'),
          env: { ...environment, ...input.resolveEnv(service.env ?? {}) },
          readiness: readiness(service),
          startupTimeoutMs: service.startupTimeoutMs,
          pollIntervalMs: service.pollIntervalMs,
          reuseExisting: input.reuseExisting || service.reuseExisting,
          output: input.output,
        },
        {
          ...options,
          onOutput: (line: ApplicationOutputLine) =>
            options.onOutput?.({ ...line, line: `${prefix}${line.line}` }),
        },
      )
      started.push(managed)
      Object.assign(environment, serviceExports(service))
    }
  } catch (error) {
    await stopAll(started)
    throw error
  }
  return { environment, stop: () => stopAll(started) }
}

import type { SecretValues } from '@pickle-spec/runner'
import type {
  ApplicationOutputAvailability,
  ApplicationOutputLine,
} from '../../server/server'
import { startServer } from '../../server/server'
import { type ManagedServices, startServices } from '../../server/services'
import type { ApplicationDiagnosticBuffer } from '../application-diagnostics'
import { createApplicationDiagnosticBuffer } from '../application-diagnostics'
import { resolveApplicationOutput } from '../application-output'
import { environmentWithSecrets } from './secret-handles'
import type { ResolvedProjectRunConfiguration } from './targets'
import type { ProjectRunOptions, StartProjectRunInput } from './types'

export type ManagedProjectServer = Awaited<ReturnType<typeof startServer>>

export type StartedApplicationDiagnostics = {
  server: ManagedProjectServer
  services: ManagedServices
  diagnostics: ApplicationDiagnosticBuffer
}

/** Stops the server, then the services, waiting briefly for captured output. */
export async function stopApplication(
  application: Pick<StartedApplicationDiagnostics, 'server' | 'services'>,
): Promise<void> {
  if (application.server) {
    application.server.stop()
    await Promise.race([
      application.server.outputComplete.catch(() => {}),
      Bun.sleep(1_000),
    ])
  }
  await application.services.stop()
}

/**
 * Starts configured services in order, then the application server with the
 * service exports in its environment, and captures their output.
 */
export async function startApplicationDiagnostics(
  input: StartProjectRunInput,
  args: ProjectRunOptions,
  targets: ResolvedProjectRunConfiguration['targets'],
  secrets?: SecretValues,
): Promise<StartedApplicationDiagnostics> {
  const applicationOutput = resolveApplicationOutput(
    input.config,
    targets.map(({ executionTargetProfile }) => executionTargetProfile),
    args.applicationOutput,
  )
  const pendingOutput: ApplicationOutputLine[] = []
  let diagnostics: ApplicationDiagnosticBuffer | undefined
  const onOutput = (line: ApplicationOutputLine) => {
    if (diagnostics) diagnostics.record(line)
    else pendingOutput.push(line)
  }
  const services = await startServices(
    {
      services: input.config.services,
      root: input.root,
      resolveEnv: (env) => environmentWithSecrets(env, secrets),
      output: applicationOutput.capture,
      reuseExisting: args.reuseServer,
    },
    { signal: input.signal, onOutput },
  )
  let server: ManagedProjectServer
  try {
    server = await startServer(
      {
        ...input.config.server,
        output: applicationOutput.capture,
        reuseExisting: args.reuseServer
          ? true
          : input.config.server?.reuseExisting,
      },
      {
        signal: input.signal,
        onOutput,
        env:
          Object.keys(services.environment).length > 0
            ? services.environment
            : undefined,
      },
    )
  } catch (error) {
    await services.stop()
    throw error
  }
  const unavailableOutput: ApplicationOutputAvailability = {
    stdout: applicationOutput.capture.stdout
      ? 'not-supported'
      : 'not-requested',
    stderr: applicationOutput.capture.stderr
      ? 'not-supported'
      : 'not-requested',
  }
  diagnostics = createApplicationDiagnosticBuffer({
    profiles: applicationOutput.profiles,
    availability: server?.outputAvailability ?? unavailableOutput,
    onDiagnostic: input.onApplicationDiagnostic,
  })
  for (const line of pendingOutput) diagnostics.record(line)
  return { server, services, diagnostics }
}

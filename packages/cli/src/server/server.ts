import type { Subprocess } from 'bun'
import type { ServerConfig } from '../configuration/config'

/** A process Pickle starts for a run, or a reused one that already answered. */
export interface ManagedProcess {
  mode: 'spawned' | 'reused'
  outputAvailability: ApplicationOutputAvailability
  outputComplete: Promise<void>
  stop(): void
}

export interface ManagedServer extends ManagedProcess {
  url: string
}

/** How Pickle decides that a started process is ready. */
export type ProcessReadiness =
  | { kind: 'http'; url: string; readinessPath?: string }
  | { kind: 'tcp'; port: number }

/** One shell command run as a managed process: the server or a service. */
export interface ManagedProcessSpec {
  /** Names the process in errors, such as `Server` or `Service "mail"`. */
  label: string
  command: string
  cwd: string
  /** Added to the inherited environment of the process. */
  env?: Readonly<Record<string, string>>
  readiness: ProcessReadiness
  startupTimeoutMs?: number
  pollIntervalMs?: number
  reuseExisting?: boolean
  output?: ServerConfig['output']
}

export type ApplicationOutputStream = 'stdout' | 'stderr'

export interface ApplicationOutputLine {
  occurredAt: string
  stream: ApplicationOutputStream
  line: string
}

export type ApplicationOutputAvailabilityState =
  | 'available'
  | 'not-requested'
  | 'not-supported'

export type ApplicationOutputAvailability = Record<
  ApplicationOutputStream,
  ApplicationOutputAvailabilityState
>

type ManagedApplicationProcess = Pick<
  Subprocess,
  'pid' | 'stdout' | 'stderr' | 'kill'
>

interface ServerSpawnOptions {
  cwd: string
  env?: Record<string, string | undefined>
  detached: boolean
  stdout: 'ignore' | 'pipe'
  stderr: 'ignore' | 'pipe'
}

export interface ServerRuntime {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
  /** Whether a TCP connection to the local port succeeds; defaults to `Bun.connect`. */
  probePort?(port: number): Promise<boolean>
  sleep(durationMs: number): Promise<void>
  spawn(
    command: string[],
    options: ServerSpawnOptions,
  ): ManagedApplicationProcess
}

export interface StartServerOptions {
  runtime?: ServerRuntime
  signal?: AbortSignal
  now?: () => Date
  onOutput?: (line: ApplicationOutputLine) => void | Promise<void>
}

async function probeLocalPort(port: number): Promise<boolean> {
  try {
    const socket = await Bun.connect({
      hostname: 'localhost',
      port,
      socket: { data() {}, error() {} },
    })
    socket.end()
    return true
  } catch {
    return false
  }
}

const runtime: ServerRuntime = {
  fetch,
  probePort: probeLocalPort,
  sleep: Bun.sleep,
  spawn: (command, options) => Bun.spawn(command, options),
}

function outputAvailability(
  config: Pick<ManagedProcessSpec, 'output'>,
  supported: boolean,
): ApplicationOutputAvailability {
  const state = (stream: ApplicationOutputStream) => {
    if (!config.output?.[stream]) return 'not-requested' as const
    return supported ? ('available' as const) : ('not-supported' as const)
  }
  return { stdout: state('stdout'), stderr: state('stderr') }
}

async function observeOutput(
  source: ReadableStream<Uint8Array>,
  stream: ApplicationOutputStream,
  now: () => Date,
  onOutput?: StartServerOptions['onOutput'],
): Promise<void> {
  const decoder = new TextDecoder()
  const reader = source.getReader()
  let pending = ''
  const emit = async (line: string) => {
    await onOutput?.({ occurredAt: now().toISOString(), stream, line })
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) await emit(line.replace(/\r$/, ''))
    }
    pending += decoder.decode()
    if (pending.length > 0) await emit(pending.replace(/\r$/, ''))
  } finally {
    reader.releaseLock()
  }
}

/** Stops the process group a detached child leads (the child itself on Windows). */
export function stopProcessGroup(
  child: Pick<ManagedApplicationProcess, 'pid' | 'kill'>,
): void {
  if (process.platform === 'win32') {
    child.kill()
    return
  }
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch (error) {
    if (
      (error instanceof Error && 'code' in error ? error.code : undefined) !==
      'ESRCH'
    )
      throw error
  }
}

export function commandForShell(command: string): string[] {
  return process.platform === 'win32'
    ? ['cmd.exe', '/d', '/s', '/c', command]
    : ['/bin/sh', '-c', command]
}

function serverUrl(config: ServerConfig): string {
  const url =
    config.url ?? (config.port ? `http://localhost:${config.port}` : undefined)
  if (!url) throw new Error('server.command requires server.url or server.port')
  return url
}

async function isHealthy(
  readiness: ProcessReadiness,
  deadline: number,
  serverRuntime: ServerRuntime,
  signal?: AbortSignal,
): Promise<boolean> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return false
  if (readiness.kind === 'tcp') {
    return serverRuntime.probePort
      ? serverRuntime.probePort(readiness.port)
      : probeLocalPort(readiness.port)
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  const timeout = setTimeout(() => controller.abort(), remaining)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await serverRuntime.fetch(
      readiness.readinessPath
        ? new URL(readiness.readinessPath, readiness.url)
        : readiness.url,
      { signal: controller.signal },
    )
    return readiness.readinessPath
      ? response.status >= 200 && response.status < 400
      : response.status < 500
  } catch {
    return false
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', onAbort)
  }
}

function cancellationError(): DOMException {
  return new DOMException('Server startup cancelled', 'AbortError')
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancellationError()
}

async function waitForPoll(
  durationMs: number,
  serverRuntime: ServerRuntime,
  signal?: AbortSignal,
): Promise<void> {
  if (!signal) {
    await serverRuntime.sleep(durationMs)
    return
  }
  throwIfCancelled(signal)
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', onAbort)
      reject(cancellationError())
    }
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, durationMs)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
}

function readinessTarget(readiness: ProcessReadiness): string {
  return readiness.kind === 'http'
    ? `URL: "${readiness.url}"`
    : `Port: ${readiness.port}`
}

async function reusableProcess(
  spec: ManagedProcessSpec,
  deadline: number,
  serverRuntime: ServerRuntime,
  signal?: AbortSignal,
): Promise<ManagedProcess | undefined> {
  if (!spec.reuseExisting) return undefined
  if (!(await isHealthy(spec.readiness, deadline, serverRuntime, signal))) {
    return undefined
  }
  throwIfCancelled(signal)
  return {
    mode: 'reused',
    outputAvailability: outputAvailability(spec, false),
    outputComplete: Promise.resolve(),
    stop() {},
  }
}

function observeConfiguredOutput(
  spec: ManagedProcessSpec,
  child: ManagedApplicationProcess,
  now: () => Date,
  onOutput?: StartServerOptions['onOutput'],
): Promise<void> {
  const tasks: Promise<void>[] = []
  if (spec.output?.stdout && child.stdout instanceof ReadableStream) {
    tasks.push(observeOutput(child.stdout, 'stdout', now, onOutput))
  }
  if (spec.output?.stderr && child.stderr instanceof ReadableStream) {
    tasks.push(observeOutput(child.stderr, 'stderr', now, onOutput))
  }
  return Promise.all(tasks).then(() => {})
}

async function waitForReadiness(
  spec: ManagedProcessSpec,
  deadline: number,
  serverRuntime: ServerRuntime,
  signal?: AbortSignal,
): Promise<boolean> {
  while (Date.now() < deadline) {
    throwIfCancelled(signal)
    if (await isHealthy(spec.readiness, deadline, serverRuntime, signal)) {
      return true
    }
    throwIfCancelled(signal)
    const remaining = deadline - Date.now()
    if (remaining <= 0) return false
    await waitForPoll(
      Math.min(spec.pollIntervalMs ?? 500, remaining),
      serverRuntime,
      signal,
    )
  }
  return false
}

/**
 * Starts a shell command in its own process group and waits until its
 * readiness check passes, or reuses a process that already passes it.
 */
export async function startManagedProcess(
  spec: ManagedProcessSpec,
  options: StartServerOptions = {},
): Promise<ManagedProcess> {
  const serverRuntime = options.runtime ?? runtime
  const signal = options.signal
  const now = options.now ?? (() => new Date())
  throwIfCancelled(signal)
  const timeoutMs = spec.startupTimeoutMs ?? 30_000
  const deadline = Date.now() + timeoutMs

  const existing = await reusableProcess(spec, deadline, serverRuntime, signal)
  if (existing) return existing

  throwIfCancelled(signal)
  const child = serverRuntime.spawn(commandForShell(spec.command), {
    cwd: spec.cwd,
    env: spec.env ? { ...process.env, ...spec.env } : undefined,
    detached: process.platform !== 'win32',
    stdout: spec.output?.stdout ? 'pipe' : 'ignore',
    stderr: spec.output?.stderr ? 'pipe' : 'ignore',
  })
  const outputComplete = observeConfiguredOutput(
    spec,
    child,
    now,
    options.onOutput,
  )
  try {
    const started = await waitForReadiness(
      spec,
      deadline,
      serverRuntime,
      signal,
    )
    throwIfCancelled(signal)
    if (started) {
      return {
        mode: 'spawned',
        outputAvailability: outputAvailability(spec, true),
        outputComplete,
        stop: () => stopProcessGroup(child),
      }
    }
    throw new Error(
      `${spec.label} failed to start within ${timeoutMs}ms. Command: "${spec.command}", ${readinessTarget(spec.readiness)}`,
    )
  } catch (error) {
    stopProcessGroup(child)
    throw error
  }
}

export async function startServer(
  config: ServerConfig,
  options: StartServerOptions & {
    /** Added to the server's inherited environment, such as service exports. */
    env?: Readonly<Record<string, string>>
  } = {},
): Promise<ManagedServer | undefined> {
  if (!config.command) return undefined
  throwIfCancelled(options.signal)
  const url = serverUrl(config)
  const managed = await startManagedProcess(
    {
      label: 'Server',
      command: config.command,
      cwd: process.cwd(),
      env: options.env,
      readiness: { kind: 'http', url, readinessPath: config.readinessPath },
      startupTimeoutMs: config.startupTimeoutMs,
      pollIntervalMs: config.pollIntervalMs,
      reuseExisting: config.reuseExisting,
      output: config.output,
    },
    options,
  )
  return { ...managed, url }
}

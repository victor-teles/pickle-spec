import cliPackage from '../../package.json' with { type: 'json' }
import type { McpCommandInput } from '../command-inputs'
import { errorMessage } from '../terminal/command-error'
import { createMcpProject } from './mcp-project'
import { createLineDecoder, createMcpSession } from './mcp-protocol'
import { createSecretRedactor } from './mcp-redaction'
import { createPickleToolRegistry } from './mcp-tools'

const instructions = [
  'Pickle Spec runs Gherkin Specifications against web and mobile applications.',
  'Typical loop: list_specifications, check_readiness, start_run, then poll get_run (or get_run_events with waitMs) until status is "finished", then get_test_results and get_artifact for failures.',
  'Report result states exactly as returned: passed, failed, skipped, cancelled, infrastructure-error, and flaky. executionMode "replay" with inferenceCount 0 means no model inference ran; use cacheOnly to require that.',
  'For a failed result, read get_failure_trace first: it summarizes steps, the Replay stop reason, the error, screenshots, and application log lines.',
  'To look at the running application before writing a Specification, open_session, then observe, act, locate, and screenshot, and close_session when done. act and locate make one model call each; observe and screenshot make none. There is no code execution.',
  'This server reads and runs; it never edits Feature files, configuration, or the Execution cache.',
].join(' ')

type ProtocolWriter = (message: string) => void

/**
 * Reserves stdout for protocol messages. Console output and stray stdout
 * writes from adapters or libraries go to stderr instead.
 */
function reserveStdoutForProtocol(): ProtocolWriter {
  const stdout = process.stdout
  const stderr = process.stderr
  const writeProtocol = stdout.write.bind(stdout)
  stdout.write = stderr.write.bind(stderr)
  console.log = console.error
  console.info = console.error
  console.debug = console.error
  return (message) => {
    writeProtocol(`${message}\n`)
  }
}

function log(message: string): void {
  process.stderr.write(`pickle mcp: ${message}\n`)
}

interface StopSignal {
  stopped: Promise<void>
  dispose(): void
}

function stopSignal(): StopSignal {
  const { promise: stopped, resolve: stop } = Promise.withResolvers<void>()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  return {
    stopped,
    dispose() {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    },
  }
}

/** Reads stdin until it closes ('closed') or a signal stops the server. */
async function readMessages(
  receive: (line: string) => void,
  stopped: Promise<void>,
): Promise<'closed' | 'stopped'> {
  const decoder = createLineDecoder(receive)
  const reader = Bun.stdin.stream().getReader()
  const stop = stopped.then(() => 'stopped' as const)
  try {
    while (true) {
      const chunk = await Promise.race([reader.read(), stop])
      if (chunk === 'stopped') return chunk
      if (chunk.done) break
      decoder.push(chunk.value)
    }
    decoder.end()
    return 'closed'
  } finally {
    reader.releaseLock()
  }
}

/**
 * `pickle mcp`: a Model Context Protocol server over stdio. It lists
 * Specifications, checks readiness, starts persisted test runs, and reads
 * their events, results, and artifacts. It exits when stdin closes.
 */
export async function runMcpCommand(input: McpCommandInput): Promise<number> {
  const send = reserveStdoutForProtocol()
  const project = createMcpProject({
    root: process.cwd(),
    configPath: input.configPath,
    extensionsPath: input.extensionsPath,
    log,
  })
  await project.refreshSecrets()
  const session = createMcpSession({
    server: {
      name: 'pickle-spec',
      title: 'Pickle Spec',
      version: cliPackage.version,
    },
    instructions,
    tools: createPickleToolRegistry(
      project,
      createSecretRedactor(project.secrets),
    ),
    send,
    log,
  })
  const pending = new Set<Promise<void>>()
  const signal = stopSignal()
  log(`serving ${process.cwd()} over stdio`)
  let ending: 'closed' | 'stopped' = 'stopped'
  try {
    ending = await readMessages((line) => {
      const handled = session
        .receive(line)
        .catch((error) => log(errorMessage(error)))
        .finally(() => pending.delete(handled))
      pending.add(handled)
    }, signal.stopped)
  } finally {
    signal.dispose()
    // After stdin closes, answer requests already received; on a signal,
    // abandon them. Either way, runs this process started are cancelled
    // and finalized before exit.
    if (ending === 'stopped') session.close()
    await Promise.all(pending)
    session.close()
    await project.close()
  }
  return 0
}

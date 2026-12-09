import { localBrowser } from '@browserbasehq/stagehand'
import type { EnvironmentDiagnostic } from '@pickle-spec/runner'
import type { BrowserProviderRegistry } from '../providers/browser-provider'
import { diagnoseBrowserProvider } from '../providers/browser-providers'
import type { WebAdapterOptions } from './web-options'
import { browserProviderId } from './web-options'

interface LocalBrowserProcess {
  close(): Promise<void>
}

export interface WebEnvironmentRuntime {
  launchLocalBrowser(options: {
    headless: boolean
  }): Promise<LocalBrowserProcess>
}

const defaultRuntime: WebEnvironmentRuntime = {
  launchLocalBrowser: (options) => localBrowser.launch(options),
}

/** Profiles with the same key share one doctor check. */
export function webEnvironmentProbeKey(options: WebAdapterOptions): string {
  const providerId = browserProviderId(options.browser)
  if (providerId === 'local') {
    return `local:${options.browser?.headless ?? true}`
  }
  if (providerId === 'cdp' || providerId === 'browserbase') return providerId
  return `${providerId}:${JSON.stringify(options.browser?.providerOptions ?? {})}`
}

export async function diagnoseWebEnvironment(
  options: WebAdapterOptions,
  runtime: WebEnvironmentRuntime = defaultRuntime,
  registry?: BrowserProviderRegistry,
): Promise<EnvironmentDiagnostic> {
  return diagnoseBrowserProvider(options, runtime, registry)
}

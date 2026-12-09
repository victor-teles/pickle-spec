/** A JSON value in `web.browser.providerOptions`. */
export type BrowserProviderOptionValue =
  | string
  | number
  | boolean
  | null
  | BrowserProviderOptionValue[]
  | { [key: string]: BrowserProviderOptionValue }

/** `web.browser.providerOptions`: non-secret settings such as a region. */
export type BrowserProviderOptions = Readonly<
  Record<string, BrowserProviderOptionValue>
>

/** What Pickle passes to a provider's readiness check. */
export interface BrowserProviderCheckContext {
  /** `web.browser.providerOptions`, after `parseOptions` when the provider has it. */
  options: BrowserProviderOptions
  /** Values of the provider's declared `credentials`, by name. Never log them. */
  credentials: Readonly<Record<string, string>>
}

/** What Pickle passes to a provider when it needs a browser. */
export interface BrowserProviderContext extends BrowserProviderCheckContext {
  /** `web.browser.headless` (true unless the run is headed). */
  headless: boolean
  signal?: AbortSignal
}

/** A remote browser the provider opened for one Pickle browser process. */
export interface BrowserProviderSession {
  /**
   * HTTP(S) or WS(S) Chrome DevTools Protocol endpoint. It may carry a token:
   * Pickle never records it and reports only its origin.
   */
  cdpUrl: string
  /** Set when the browser already has the Stagehand extension loaded. */
  extensionId?: string
  /** Releases the remote browser. Called once, after Pickle disconnects. */
  close?(): Promise<void>
}

/**
 * A cloud or self-hosted browser that Pickle attaches to over CDP. Register it
 * in `pickle.extensions.ts` under `browserProviders.<id>` and select it with
 * `web.browser.provider: "<id>"`.
 */
export interface BrowserProvider {
  /**
   * Environment variable names the provider needs, such as `MY_CLOUD_API_KEY`.
   * Each is read from the environment, then from the Studio credential store
   * when it is declared under `secrets`. Values never go in configuration.
   */
  credentials?: readonly string[]
  /**
   * Validates and normalizes `web.browser.providerOptions` (`{}` when absent);
   * throw an Error to reject them.
   */
  parseOptions?(options: BrowserProviderOptions): BrowserProviderOptions
  /** Opens one remote browser and returns its CDP endpoint. */
  connect(context: BrowserProviderContext): Promise<BrowserProviderSession>
  /**
   * Optional readiness check for `pickle doctor`, for example an account
   * request. Return a short status, or throw an Error that says what to fix.
   */
  check?(context: BrowserProviderCheckContext): Promise<string | void>
}

/** The browser providers available to a web adapter. */
export interface BrowserProviderRegistry {
  /** Custom providers by id, from `pickle.extensions.ts`. */
  providers?: Readonly<Record<string, BrowserProvider>>
  /** Resolves a declared credential; defaults to the environment variable. */
  credential?(name: string): Promise<string | undefined>
}

/** Types a custom browser provider; it returns the provider unchanged. */
export function defineBrowserProvider(
  provider: BrowserProvider,
): BrowserProvider {
  return provider
}

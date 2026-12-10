import { z } from 'zod'
import type { ExecutionTargetAdapter } from '@pickle-spec/runner'
import {
  type BrowserProvider,
  browserProviderIdPattern,
  builtInBrowserProviderIds,
  type WebAutomationFactory,
} from '@pickle-spec/web'

export interface SpecificationAuthoringInput {
  prompt: string
  currentSource?: string
}

export interface Extensions {
  adapter?: ExecutionTargetAdapter
  adapters?: Record<string, ExecutionTargetAdapter>
  webAutomationFactory?: WebAutomationFactory
  /** Custom browser providers by id, selected with `web.browser.provider`. */
  browserProviders?: Record<string, BrowserProvider>
  authorSpecification?: (
    input: SpecificationAuthoringInput,
  ) => Promise<{ source: string }>
}

const adapterSchema = z.custom<ExecutionTargetAdapter>(
  (value) => z.object({ openSession: z.function() }).safeParse(value).success,
  'Extension adapters must expose openSession(input)',
)
const webAutomationFactorySchema = z.custom<WebAutomationFactory>(
  (value) => z.object({ launch: z.function() }).safeParse(value).success,
  'webAutomationFactory must expose launch(input)',
)
const browserProviderSchema = z.custom<BrowserProvider>(
  (value) => z.object({ connect: z.function() }).safeParse(value).success,
  'Browser providers must expose connect(context)',
)
const browserProviderIdSchema = z
  .string()
  .regex(browserProviderIdPattern, {
    error: 'browserProviders keys must be lowercase ids such as my-cloud',
  })
  .refine(
    (id) => !builtInBrowserProviderIds.some((builtIn) => builtIn === id),
    { error: 'browserProviders cannot replace a built-in provider' },
  )
const authorSpecificationSchema = z.custom<
  NonNullable<Extensions['authorSpecification']>
>(
  (value) => z.function().safeParse(value).success,
  'authorSpecification must be a function',
)
export const extensionsSchema = z.object({
  adapter: adapterSchema.optional(),
  adapters: z.record(z.string(), adapterSchema).optional(),
  webAutomationFactory: webAutomationFactorySchema.optional(),
  browserProviders: z
    .record(browserProviderIdSchema, browserProviderSchema)
    .optional(),
  authorSpecification: authorSpecificationSchema.optional(),
})

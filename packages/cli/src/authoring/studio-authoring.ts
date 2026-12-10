import type { StudioAuthoringGateway } from '@pickle-spec/studio'
import {
  type BrowserOptions,
  browserModelLabel,
  createWebAuthoringModel,
  type WebAuthoringModel,
} from '@pickle-spec/web'
import { type PickleConfig, webProfileOptions } from '../configuration/config'
import { browserProviderRegistry } from '../extensions/browser-providers'
import type { Extensions } from '../extensions/extensions'
import { createBuiltInSpecificationAuthor } from './built-in-author'

export interface StudioAuthoringOptions {
  root: string
  config: PickleConfig
  extensions: Pick<Extensions, 'authorSpecification' | 'browserProviders'>
  /** Loads configuration with stored Studio credentials already resolved. */
  loadConfig: () => Promise<PickleConfig>
  createModel?: (browser: BrowserOptions) => WebAuthoringModel
}

function authoringModel(value: string) {
  const separator = value.indexOf('/')
  if (separator <= 0) return { provider: value, name: value }
  return {
    provider: value.slice(0, separator),
    name: value.slice(separator + 1),
  }
}

/**
 * Chooses the Studio authoring gateway. A project `authorSpecification`
 * extension takes precedence over the built-in author.
 */
export function studioAuthoringGateway(
  options: StudioAuthoringOptions,
): StudioAuthoringGateway {
  return {
    model: authoringModel(
      browserModelLabel(webProfileOptions(options.config)[0]?.web.browser),
    ),
    propose:
      options.extensions.authorSpecification ??
      createBuiltInSpecificationAuthor({
        root: options.root,
        loadConfig: options.loadConfig,
        createModel:
          options.createModel ??
          ((browser) =>
            createWebAuthoringModel({
              browser,
              browserProviders: browserProviderRegistry(
                options.extensions,
                options.config,
              ),
            })),
      }),
  }
}

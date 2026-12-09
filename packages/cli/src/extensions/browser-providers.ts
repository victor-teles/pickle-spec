import type { BrowserProviderRegistry } from '@pickle-spec/web'
import type { PickleConfig } from '../configuration/config'
import { declaredSecretValue } from '../configuration/secrets'
import type { Extensions } from './extensions'

const storedCredentials = {
  async get(keychain: string) {
    const { createCredentialStore } = await import('@pickle-spec/studio')
    return createCredentialStore().get(keychain)
  },
}

/**
 * The custom browser providers of `pickle.extensions.ts`. A provider
 * credential comes from its environment variable, then from the Studio
 * credential store when the name is declared under `secrets`.
 */
export function browserProviderRegistry(
  extensions: Pick<Extensions, 'browserProviders'>,
  config: Pick<PickleConfig, 'secrets'>,
): BrowserProviderRegistry {
  return {
    providers: extensions.browserProviders,
    credential: (name) => declaredSecretValue(config, name, storedCredentials),
  }
}

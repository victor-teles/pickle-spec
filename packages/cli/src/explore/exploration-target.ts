import { isLoopbackUrl, type WebAdapterOptions } from '@pickle-spec/web'
import { redactBaseUrl } from '../authoring/authoring-payload'
import { type PickleConfig, webProfileOptions } from '../configuration/config'

export interface ExplorationTarget {
  profileId: string
  web: WebAdapterOptions
  baseUrl: string
  /** Base URL without credentials, query, or fragment: what the model sees. */
  modelBaseUrl: string
  /** True when the base URL is not a loopback address. */
  remote: boolean
}

/** How a web-only feature names itself and its profile option in errors. */
export interface WebProfileWording {
  /** For example `pickle explore`. */
  feature: string
  /** For example `--profile`. */
  profileOption: string
}

const exploreWording: WebProfileWording = {
  feature: 'pickle explore',
  profileOption: '--profile',
}

/**
 * Picks the web profile a web-only feature drives: the named profile, or the
 * project's only web profile. Other adapters are refused by name.
 */
export function selectedWebProfile(
  config: PickleConfig,
  profileId: string | undefined,
  wording: WebProfileWording,
): { id: string; web: WebAdapterOptions } {
  const webProfiles = webProfileOptions(config)
  if (profileId) {
    const profile = config.executionTargetProfiles?.[profileId]
    if (!profile) {
      const known = Object.keys(config.executionTargetProfiles ?? {})
      throw new Error(
        `Unknown execution target profile "${profileId}".` +
          (known.length ? ` Available profiles: ${known.join(', ')}.` : ''),
      )
    }
    const web = webProfiles.find((candidate) => candidate.id === profileId)
    if (!web) {
      throw new Error(
        `${wording.feature} supports web profiles only; profile "${profileId}" uses the ${profile.adapter ?? 'custom'} adapter.`,
      )
    }
    return web
  }
  const [only, ...others] = webProfiles
  if (!only) {
    throw new Error(
      `${wording.feature} needs a web execution target profile with web.baseUrl in pickle.config.jsonc.`,
    )
  }
  if (others.length > 0) {
    throw new Error(
      `This project has several web profiles (${webProfiles.map(({ id }) => id).join(', ')}). Choose one with ${wording.profileOption}.`,
    )
  }
  return only
}

/**
 * Resolves the web profile an exploration drives and refuses a non-loopback
 * base URL unless `allowRemote` is set: exploration clicks through the
 * application and can change its data.
 */
export function resolveExplorationTarget(
  config: PickleConfig,
  options: { profileId?: string; allowRemote: boolean; headed?: boolean },
): ExplorationTarget {
  const profile = selectedWebProfile(config, options.profileId, exploreWording)
  const baseUrl = profile.web.baseUrl
  if (!baseUrl) {
    throw new Error(
      `Configure executionTargetProfiles.${profile.id}.web.baseUrl before exploring.`,
    )
  }
  const remote = !isLoopbackUrl(baseUrl)
  const modelBaseUrl = redactBaseUrl(baseUrl) ?? baseUrl
  if (remote && !options.allowRemote) {
    throw new Error(
      `The base URL of profile "${profile.id}" (${modelBaseUrl}) is not a local address. ` +
        'Exploration clicks through the application and can change its data, so it runs against ' +
        'localhost by default. Start the application locally, or pass --allow-remote to explore ' +
        'this address (form submissions are then blocked).',
    )
  }
  return {
    profileId: profile.id,
    web: {
      ...profile.web,
      browser: {
        ...profile.web.browser,
        headless: options.headed ? false : profile.web.browser?.headless,
      },
    },
    baseUrl,
    modelBaseUrl,
    remote,
  }
}

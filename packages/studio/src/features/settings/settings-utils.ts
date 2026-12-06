import type { StudioConfigPatch } from '../../server/contracts'
import { configConflictMessage } from '../project/config-conflict'
import { studioProjectSchema } from '../project/project.schemas'
import type { ConfigurableProject, SettingsProps } from './settings-types'

export function reasonMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function commaSeparatedValues(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * Writes a configuration patch based on the loaded file revision. When the
 * file changed on disk, Studio reloads the project instead of overwriting it.
 */
export async function saveConfigPatch<T extends ConfigurableProject>(
  props: SettingsProps<T>,
  patch: Omit<StudioConfigPatch, 'expectedRevision'>,
): Promise<boolean> {
  props.onError()
  try {
    props.onProject(
      await props.api('/api/config', studioProjectSchema, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...patch,
          expectedRevision: props.project.configRevision,
        }),
      }),
    )
    return true
  } catch (reason) {
    const message = reasonMessage(reason)
    if (message === configConflictMessage) {
      try {
        props.onProject(await props.api('/api/project', studioProjectSchema))
      } catch {
        // Keep the conflict message; the next save reloads again.
      }
    }
    props.onError(message)
    return false
  }
}

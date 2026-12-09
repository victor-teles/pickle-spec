import type { EvidencePersistencePolicy } from '@pickle-spec/runner'

export const artifactCapturePolicies = ['off', 'on-failure', 'always'] as const
export type ArtifactCapturePolicy = (typeof artifactCapturePolicies)[number]

export function resolveEvidencePersistence(input: {
  argument?: EvidencePersistencePolicy
  configured?: EvidencePersistencePolicy
  artifactsCapture?: ArtifactCapturePolicy
}): EvidencePersistencePolicy {
  return (
    input.argument ?? input.configured ?? input.artifactsCapture ?? 'always'
  )
}

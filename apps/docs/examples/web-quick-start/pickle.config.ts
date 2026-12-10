import type { PickleConfig } from '@pickle-spec/cli'

export default {
  // Pickle Spec project configuration.
  schemaVersion: 1,
  specifications: 'features/**/*.feature',
  // Lets later runs of the same commit replay without model inference.
  applicationRevision: 'git:HEAD',
  executionTargetProfiles: {
    web: {
      adapter: 'web',
      web: {
        baseUrl: 'https://example.com',
        browser: {
          modelName: 'anthropic/claude-sonnet-4-6',
        },
      },
    },
  },
} satisfies PickleConfig

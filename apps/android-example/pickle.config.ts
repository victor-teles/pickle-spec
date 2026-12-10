import type { PickleConfig } from '@pickle-spec/cli'

export default {
  schemaVersion: 1,
  specifications: 'features/**/*.feature',
  suites: {
    smoke: {
      tagExpression: '@smoke',
      states: ['active'],
    },
  },
  executionTargetProfiles: {
    android: {
      adapter: 'mobile',
      mobile: {
        application: {
          id: 'com.android.settings',
        },
        artifactDirectory: '.pickle/artifacts',
        artifacts: ['screenshot', 'device-log'],
      },
    },
  },
  execution: {
    scenarioTimeoutMs: 120000,
    stepTimeoutMs: 30000,
  },
  applicationRevision: 'android-settings-system',
  concurrency: 1,
} satisfies PickleConfig

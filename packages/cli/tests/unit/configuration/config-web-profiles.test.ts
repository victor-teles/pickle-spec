import { expect, test } from 'vitest'
import {
  normalizeWebConfiguration,
  webProfileOptions,
} from '../../../src/configuration/config'

const web = { baseUrl: 'https://example.test' }

test('moves a top-level web block into a web execution target profile', () => {
  const config = normalizeWebConfiguration({ schemaVersion: 1, web })

  expect(config).toEqual({
    schemaVersion: 1,
    executionTargetProfiles: { web: { adapter: 'web', web } },
  })
  expect(webProfileOptions(config)).toEqual([{ id: 'web', web }])
})

test('keeps the legacy profile id and capabilities when moving web settings', () => {
  const config = normalizeWebConfiguration({
    schemaVersion: 1,
    executionTargetProfile: { id: 'browser', capabilities: ['web'] },
    web,
  })

  expect(config.executionTargetProfile).toBeUndefined()
  expect(config.executionTargetProfiles).toEqual({
    browser: { adapter: 'web', capabilities: ['web'], web },
  })
})

test('uses top-level web settings as defaults for web profiles without their own', () => {
  const ownWeb = { baseUrl: 'https://own.example.test' }
  const config = normalizeWebConfiguration({
    schemaVersion: 1,
    web,
    executionTargetProfiles: {
      shared: { adapter: 'web' },
      own: { adapter: 'web', web: ownWeb },
      custom: { adapter: 'custom' },
    },
  })

  expect(config.executionTargetProfiles).toEqual({
    shared: { adapter: 'web', web },
    own: { adapter: 'web', web: ownWeb },
    custom: { adapter: 'custom' },
  })
})

test('rejects web settings attached to a non-web legacy profile', () => {
  expect(() =>
    normalizeWebConfiguration({
      schemaVersion: 1,
      executionTargetProfile: { id: 'device', adapter: 'mobile' },
      web,
    }),
  ).toThrow('Move the web settings to executionTargetProfiles.<id>.web')
})

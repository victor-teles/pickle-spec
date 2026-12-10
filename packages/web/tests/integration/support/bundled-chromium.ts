import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const macExecutables = [
  'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'Chromium.app/Contents/MacOS/Chromium',
]

/**
 * Finds Playwright's bundled Chromium. `PICKLE_TEST_CHROMIUM` overrides the
 * lookup; otherwise the newest `chromium-*` build in the Playwright cache wins.
 */
export function bundledChromium(): string | undefined {
  const configured = process.env.PICKLE_TEST_CHROMIUM
  if (configured) return existsSync(configured) ? configured : undefined
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ].filter((root): root is string => root !== undefined && existsSync(root))
  for (const root of roots) {
    const builds = readdirSync(root)
      .filter((name) => /^chromium-\d+$/.test(name))
      .toSorted((left, right) =>
        right.localeCompare(left, 'en', { numeric: true }),
      )
    for (const build of builds) {
      for (const platform of readdirSync(join(root, build))) {
        const candidates = [
          ...macExecutables.map((path) => join(root, build, platform, path)),
          join(root, build, platform, 'chrome'),
        ]
        const found = candidates.find((path) => existsSync(path))
        if (found) return found
      }
    }
  }
  return undefined
}

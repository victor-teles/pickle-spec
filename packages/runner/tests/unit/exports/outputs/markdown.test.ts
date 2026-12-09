import { describe, expect, test } from 'vitest'
import { formatMarkdownSummary } from '../../../../index'
import {
  escapeMarkdownText,
  markdownCodeBlock,
  markdownInlineCode,
} from '../../../../src/exports/markdown-summary'
import type { TestRunManifest } from '../../../../src/results/test-run-store'
import { attempt, manifest, result, step } from './fixtures'

function cacheManifest(): TestRunManifest {
  return {
    ...manifest,
    applicationRevision: 'abc123',
    results: [
      result('Replay the purchase', 'passed', {
        attempt: {
          executionMode: 'replay',
          cacheOutcome: 'hit',
          inferenceCount: 0,
        },
      }),
      result('Adapt the purchase', 'passed', {
        attempt: {
          executionMode: 'adaptive',
          cacheOutcome: 'miss',
          inferenceCount: 3,
        },
      }),
      result('Fill the cache', 'failed', {
        attempt: {
          executionMode: 'replay',
          cacheOutcome: 'miss',
          inferenceCount: 0,
          failureKind: 'cache-miss',
          message: 'Execution cache entry was not found',
        },
      }),
      result('Pay for the order', 'failed', {
        attempt: {
          executionMode: 'replay',
          cacheOutcome: 'hit',
          inferenceCount: 0,
          message: 'Payment was declined',
          steps: [
            step(0, 'passed', {
              step: { keyword: 'When', text: 'I pay', type: 'action' },
            }),
            step(1, 'failed', {
              step: {
                keyword: 'Then',
                text: 'payment is captured',
                type: 'outcome',
              },
            }),
            step(2, 'skipped'),
          ],
        },
      }),
      result('Open the storefront', 'infrastructure-error', {
        attempt: {
          executionMode: 'adaptive',
          cacheOutcome: 'fallback',
          inferenceCount: 1,
          message: 'Browser process exited',
        },
      }),
    ],
  }
}

function failures(total: number): TestRunManifest {
  return {
    ...manifest,
    results: Array.from({ length: total }, (_, index) =>
      result(`Failure ${index + 1}`, 'failed', {
        attempt: { message: `Message ${index + 1}\n${'x'.repeat(1_500)}` },
      }),
    ),
  }
}

describe('Markdown summary', () => {
  test('lists counts in the terminal summary state order with flaky results', () => {
    const summary = formatMarkdownSummary(manifest)

    expect(summary).toContain('## Pickle Spec: failed')
    expect(summary).toContain('Test run `run-ci`')
    expect(summary).toContain('duration 60.00s')
    expect(summary).toContain(
      '| Test results | Failed | Infrastructure errors | Passed | Skipped | Cancelled | Flaky |',
    )
    expect(summary).toContain('| 7 | 1 | 1 | 3 | 1 | 1 | 1 |')
    expect(summary).toContain(
      '### Failures and infrastructure errors (2)\n\n#### failed: Pay for the order',
    )
    expect(summary.indexOf('#### failed: Pay')).toBeLessThan(
      summary.indexOf('#### infrastructure error: Open'),
    )
  })

  test('tallies Replay, Adaptive mode, inference, and Cache outcomes with denominators', () => {
    const summary = formatMarkdownSummary(cacheManifest())

    expect(summary).toContain('application revision `abc123`')
    expect(summary).toContain('- Replay: 3 of 5 Test results')
    expect(summary).toContain('- Adaptive mode: 2 of 5 Test results')
    expect(summary).toContain('- Inference count: 4')
    expect(summary).toContain(
      '- Cache outcomes: hit 2, partial-hit 0, miss 2, refresh 0, fallback 1, uncacheable 0',
    )
    expect(summary).toContain('- Cache misses: 1 of 5 Test results')
  })

  test('words a cache miss, an application failure, and an infrastructure error differently', () => {
    const summary = formatMarkdownSummary(cacheManifest())
    const entry = (name: string) => {
      const start = summary.indexOf(`: ${name}`)
      return summary.slice(start, summary.indexOf('####', start + 1))
    }

    expect(entry('Fill the cache')).toContain(
      '- Failure kind: cache miss (fill the Execution cache in Adaptive mode)',
    )
    expect(entry('Pay for the order')).toContain(
      '- Failure kind: application failure',
    )
    expect(entry('Pay for the order')).toContain(
      '- Cache outcome: hit · Inference count: 0 · Attempts: 1',
    )
    expect(entry('Pay for the order')).toContain(
      '- Failing step: `Then payment is captured`',
    )
    expect(entry('Pay for the order')).toContain(
      '```text\nPayment was declined\n```',
    )
    expect(entry('Open the storefront')).toContain(
      '- Failure kind: infrastructure error',
    )
  })

  test('caps the failure list and names how many were left out', () => {
    const summary = formatMarkdownSummary(failures(5), { maxFailures: 2 })

    expect(summary).toContain('#### failed: Failure 2')
    expect(summary).not.toContain('#### failed: Failure 3')
    expect(summary).toContain('_and 3 more_')
  })

  test('truncates to maxLength by dropping failures and keeps the counts table and footer', () => {
    const summary = formatMarkdownSummary(failures(30), {
      maxLength: 8_000,
      reportUrl: 'https://github.com/acme/app/actions/runs/1',
    })

    expect(summary.length).toBeLessThanOrEqual(8_000)
    expect(summary).toContain('| 30 | 30 | 0 | 0 | 0 | 0 | 0 |')
    expect(summary).toMatch(/_and \d+ more_/)
    expect(summary).toContain(
      '[HTML report and run archive](<https://github.com/acme/app/actions/runs/1>)',
    )
    expect(summary).toContain('`pickle run --rerun run-ci --failures`')
  })

  test('shortens messages when even one failure does not fit', () => {
    const summary = formatMarkdownSummary(failures(1), { maxLength: 1_800 })

    expect(summary.length).toBeLessThanOrEqual(1_800)
    expect(summary).toContain('#### failed: Failure 1')
    expect(summary).toContain('\n…\n```')
  })

  test('renders hostile Specification, Scenario, step, and message text inert', () => {
    const hostile =
      'Fails ``` | <script>alert(1)</script> @octocat #1 [x](https://evil) **bold**\n# Heading'
    const summary = formatMarkdownSummary({
      ...manifest,
      results: [
        {
          ...result(hostile, 'failed', {
            attempt: {
              message: `${hostile}\n\`\`\`\`\nstill inside`,
              steps: [
                step(0, 'failed', {
                  step: { keyword: 'Then', text: hostile, type: 'outcome' },
                }),
              ],
            },
          }),
          specification: { name: hostile, uri: 'features/`evil`.feature' },
        },
      ],
    })

    const prose = summary
      .split('\n')
      .filter(
        (line) =>
          line.startsWith('#### ') || line.startsWith('- Specification:'),
      )
      .join('\n')
    expect(prose.split('\n')).toHaveLength(2)
    expect(prose).not.toContain('<script>')
    expect(prose).toContain('&lt;script&gt;')
    expect(prose).not.toContain('@octocat')
    expect(prose).not.toContain(' #1')
    expect(prose).toContain('@\u200boctocat #\u200b1')
    expect(prose).toContain('\\[x\\](https://evil)')
    expect(prose).toContain('\\*\\*bold\\*\\*')
    expect(prose).toContain('\\`\\`\\` \\| ')
    expect(prose).not.toMatch(/^# Heading/m)
    // The message fence is longer than the four-backtick run inside it.
    expect(summary).toContain(
      '`````text\nFails ``` | <script>alert(1)</script> @octocat #1',
    )
    expect(summary).toContain('still inside\n`````')
    expect(summary).toContain('``features/`evil`.feature``')
    expect(summary).toContain('- Failing step: ````Then Fails ``` |')
  })

  test('applies redaction to untrusted text before escaping and to the whole summary', () => {
    const canary = 'sk_live_canary_value'
    const summary = formatMarkdownSummary(
      {
        ...manifest,
        results: [
          result(`Login as ${canary}`, 'failed', {
            attempt: { message: `Token ${canary} rejected` },
          }),
        ],
      },
      { redact: (text) => text.replaceAll(canary, '<redacted>') },
    )

    expect(summary).not.toContain(canary)
    expect(summary).not.toContain('sk\\_live')
    expect(summary).toContain('Login as &lt;redacted&gt;')
    expect(summary).toContain('Token <redacted> rejected')
  })

  test('shows profile IDs only when the run has several profiles', () => {
    const single = formatMarkdownSummary(manifest)
    const failing = result('Pay for the order', 'failed', {
      attempt: { message: 'Payment was declined' },
    })
    const multiple = formatMarkdownSummary({
      ...manifest,
      results: [
        failing,
        {
          ...failing,
          executionTargetProfile: { id: 'mobile-safari' },
        },
      ],
    })

    expect(single).not.toContain('- Profile:')
    expect(multiple).toContain('- Profile: `deterministic`')
    expect(multiple).toContain('- Profile: `mobile-safari`')
  })

  test('records shard coordinates and merge provenance', () => {
    const summary = formatMarkdownSummary({
      ...manifest,
      shard: { index: 2, total: 3 },
      mergedFrom: ['run-1', 'run-2'],
    })

    expect(summary).toContain('shard 2 of 3')
    expect(summary).toContain('Merged from 2 Test runs: `run-1`, `run-2`')
  })

  test('omits a report link that is not an http URL', () => {
    const summary = formatMarkdownSummary(manifest, {
      reportUrl: 'javascript:alert(1)',
    })

    expect(summary).not.toContain('HTML report and run archive')
    expect(summary).not.toContain('javascript:')
  })

  test('flaky retries in the counts table', () => {
    const summary = formatMarkdownSummary({
      ...manifest,
      results: [
        result('Retry', 'passed', {
          attempts: [attempt('failed', {}, 1), attempt('passed', {}, 2)],
          flaky: true,
        }),
      ],
      state: 'passed',
    })

    expect(summary).toContain('## Pickle Spec: passed')
    expect(summary).toContain('| 1 | 0 | 0 | 1 | 0 | 0 | 1 |')
    expect(summary).not.toContain('### Failures')
  })
})

describe('Markdown escaping helpers', () => {
  test('inline code is longer than any backtick run in its content', () => {
    expect(markdownInlineCode('a ``b`` c')).toBe('```a ``b`` c```')
    expect(markdownInlineCode('`edge`')).toBe('`` `edge` ``')
    expect(markdownInlineCode('line\nbreak')).toBe('`line break`')
  })

  test('code blocks use a fence of at least three backticks', () => {
    expect(markdownCodeBlock('plain')).toBe('```text\nplain\n```')
    expect(markdownCodeBlock('a ````` b')).toBe('``````text\na ````` b\n``````')
  })

  test('prose escaping keeps text on one line and neutralizes mentions', () => {
    expect(escapeMarkdownText('a|b\nc @user #2 <b>')).toBe(
      'a\\|b c @​user #​2 &lt;b&gt;',
    )
  })
})

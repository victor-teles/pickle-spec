import type { Metadata } from 'next'
import Link from 'next/link'
import { roadmapUrl } from '@/lib/site-links'

// Public claim surface. Facts about other tools were read on 2026-12-05
// (plan 003 "Benchmark", plan 004 gap table). Re-check them before publishing.

type ComparisonRow = {
  topic: string
  pickle: string
  codeFirst: string
  hybrid: string
}

type Alternative = {
  title: string
  summary: string
  choosePickle: string[]
  keepCurrent: string[]
}

type Gap = {
  title: string
  detail: string
}

const comparisonRows: ComparisonRow[] = [
  {
    topic: 'What a test is',
    pickle: 'A Gherkin Specification in the repository.',
    codeFirst: 'TypeScript or JavaScript test code.',
    hybrid: 'TypeScript tests that mix locators with agent steps.',
  },
  {
    topic: 'Who can review it',
    pickle: 'Anyone who can read the Scenario text in the pull request.',
    codeFirst: 'People who read the test code.',
    hybrid: 'People who read TypeScript.',
  },
  {
    topic: 'Model calls',
    pickle:
      'Adaptive runs use a model. Replay reuses the stored path without one, and --cache-only fails instead of calling a model.',
    codeFirst: 'None.',
    hybrid:
      'Agent steps use a model. Verified steps replay from a cache without one.',
  },
  {
    topic: 'Stored paths',
    pickle:
      'A local Execution cache. The generated GitHub workflow keeps a CI copy in the GitHub Actions cache.',
    codeFirst: 'Not applicable. Selectors live in the test code.',
    hybrid: 'A cache directory that can be committed or shared.',
  },
  {
    topic: 'Seeing a run',
    pickle:
      'A local Studio with the live run, Needs attention, and the step timeline. HTML, JUnit, and Allure exports.',
    codeFirst: 'Mature reporters and trace tooling.',
    hybrid: 'HTML reports, traces, video, and a pull request comment reporter.',
  },
  {
    topic: 'Mobile',
    pickle: 'Android Emulator and iOS Simulator, in beta.',
    codeFirst: 'Web browsers. Native apps need other tools.',
    hybrid: 'Mobile through agent-device.',
  },
  {
    topic: 'License',
    pickle: 'MIT.',
    codeFirst: 'Open source (Playwright: Apache-2.0, Cypress: MIT).',
    hybrid: 'e2e: Apache-2.0.',
  },
]

const alternatives: Alternative[] = [
  {
    title: 'Code-first runners',
    summary: 'Playwright, Cypress, and similar frameworks.',
    choosePickle: [
      'Product, QA, or other reviewers need to read what a test checks.',
      'A coding agent writes most of the tests and a person approves them.',
      'You want a run you can watch and diagnose in a local UI.',
    ],
    keepCurrent: [
      'Your suite is stable and the team reads test code comfortably.',
      'You need zero model calls, including on the first run.',
      'You depend on their browser coverage, fixtures, or ecosystem.',
    ],
  },
  {
    title: 'Hybrid agent runners',
    summary: 'For example e2e, which mixes locators with agent steps.',
    choosePickle: [
      'Tests should read as behaviour, not as TypeScript.',
      'You want a local Studio to watch runs and see why a Scenario failed.',
      'Your team already writes Gherkin.',
    ],
    keepCurrent: [
      'You need features Pickle Spec has not shipped: session reuse, a pull request comment reporter, a committed cache, visual comparison, or app exploration.',
      'You prefer tests written in TypeScript.',
      'You need cloud device providers or physical phones.',
    ],
  },
  {
    title: 'Agent-only browsing',
    summary:
      'A coding agent driving a browser through MCP tools, without a test runner.',
    choosePickle: [
      'A check must run again later and give the same answer.',
      'Results need exact states, and you need to know whether a run used the cache or a model.',
      'The check belongs in CI.',
    ],
    keepCurrent: [
      'You are exploring once and do not need a repeatable test.',
      'There is nothing to keep in the repository.',
    ],
  },
]

const gaps: Gap[] = [
  {
    title: 'Sign in once, reuse the session',
    detail: 'Authenticated Scenarios need their own sign-in steps today.',
  },
  {
    title: 'Pull request comment reporter',
    detail: 'CI writes JUnit, HTML, and an archive, but no PR comment.',
  },
  {
    title: 'Portable, committed cache',
    detail:
      'The Execution cache is local. CI keeps its own copy in the GitHub Actions cache.',
  },
  {
    title: 'Visual comparison',
    detail: 'There are no screenshot baselines yet.',
  },
  {
    title: 'Exploration of a running app',
    detail:
      'Studio can propose a Specification from a text request, but it does not explore the app.',
  },
  {
    title: 'Live browser tools over MCP',
    detail:
      'pickle mcp reads the project and starts runs. It does not drive a browser.',
  },
]

export const metadata: Metadata = {
  title: 'Compare',
  description:
    'How Pickle Spec compares with code-first runners, hybrid agent runners, and agent-only browsing, and when to keep your current tool.',
  alternates: { canonical: '/compare' },
}

export default function ComparePage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <section className="container page-hero">
        <span className="section-tag">Compare</span>
        <h1 className="page-title">How Pickle Spec compares</h1>
        <p className="page-lead">
          Where Pickle Spec fits, where another tool fits better, and what it
          does not do yet.
        </p>
        <p className="page-meta">
          Facts about other tools checked on 5 December 2026.
        </p>
      </section>

      <section className="container page-section" aria-labelledby="glance">
        <span className="section-tag">At a glance</span>
        <h2 className="chapter-heading" id="glance">
          Three ways to write end-to-end tests
        </h2>
        <div
          className="compare-scroll"
          role="region"
          aria-label="Comparison table"
          tabIndex={0}
        >
          <table className="compare-table">
            <thead>
              <tr>
                <td />
                <th scope="col" className="is-pickle">
                  Pickle Spec
                </th>
                <th scope="col">Code-first runners</th>
                <th scope="col">Hybrid agent runners</th>
              </tr>
            </thead>
            <tbody>
              {comparisonRows.map((row) => (
                <tr key={row.topic}>
                  <th scope="row">{row.topic}</th>
                  <td className="is-pickle">{row.pickle}</td>
                  <td>{row.codeFirst}</td>
                  <td>{row.hybrid}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="container page-section" aria-labelledby="keep">
        <span className="section-tag">When to keep your current tool</span>
        <h2 className="chapter-heading" id="keep">
          Choose by the job, not by the tool
        </h2>
        <div className="page-grid page-grid-3">
          {alternatives.map((alternative) => (
            <article className="page-card" key={alternative.title}>
              <h3 className="page-card-title">{alternative.title}</h3>
              <p className="page-card-copy">{alternative.summary}</p>
              <p className="list-label">Choose Pickle Spec when</p>
              <ul className="page-list">
                {alternative.choosePickle.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className="list-label">Keep your current tool when</p>
              <ul className="page-list is-muted">
                {alternative.keepCurrent.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="container page-section" aria-labelledby="gaps">
        <span className="section-tag">Not yet</span>
        <h2 className="chapter-heading" id="gaps">
          What Pickle Spec does not do yet
        </h2>
        <p className="body-copy page-intro">
          These are planned. None of them is available today. The{' '}
          <a
            className="text-link"
            href={roadmapUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            roadmap
          </a>{' '}
          has the current order.
        </p>
        <div className="page-grid page-grid-3">
          {gaps.map((gap) => (
            <article className="page-card" key={gap.title}>
              <span className="planned-label">Planned</span>
              <h3 className="page-card-title">{gap.title}</h3>
              <p className="page-card-copy">{gap.detail}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="container page-section page-cta">
        <h2 className="chapter-heading">Try it on your app</h2>
        <div className="page-actions">
          <Link href="/docs/web/quick-start" className="btn btn-primary">
            Get started
          </Link>
          <Link href="/docs/guides/coding-agents" className="btn btn-secondary">
            Use with coding agents
          </Link>
        </div>
      </section>
    </main>
  )
}

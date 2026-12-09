import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { repoUrl } from '@/lib/site-links'

// Public claim surface. Every statement here was checked against the source on
// 2026-12-05 (GitHub REST API entry: 2026-12-06,
// packages/cli/src/ci/github-report.ts and github-api.ts; npm registry entry:
// 2026-12-08, packages/cli/src/doctor/version-check.ts); cite the code when
// you change one. Do not claim that secrets are
// kept out of model input, that exports are scrubbed of keys, or that
// dependencies send no telemetry: none of that is true today.

type Fact = {
  title: string
  body: ReactNode
}

const localData: Fact[] = [
  {
    title: 'Specifications',
    body: (
      <>
        Your <code>.feature</code> files, in your repository. Studio writes one
        only when you save it.
      </>
    ),
  },
  {
    title: 'Test runs and evidence',
    body: (
      <>
        Run events, results, screenshots, and logs go to{' '}
        <code>~/.pickle/projects/</code>, outside the repository.{' '}
        <code>PICKLE_HOME</code> moves this folder.
      </>
    ),
  },
  {
    title: 'Execution cache',
    body: (
      <>
        One SQLite file, <code>~/.pickle/execution-cache.sqlite</code>, with up
        to 100 MiB per project by default. <code>PICKLE_CACHE_ROOT</code> moves
        it.
      </>
    ),
  },
  {
    title: 'Execution plans',
    body: (
      <>
        Execution plan revisions are stored in <code>.pickle/</code> inside the
        project.
      </>
    ),
  },
  {
    title: 'Model keys saved in Studio',
    body: (
      <>
        The macOS Keychain. On other systems, plain files in{' '}
        <code>~/.pickle/credentials/</code>. The configuration file holds only a
        reference to the key.
      </>
    ),
  },
  {
    title: 'No hosted service',
    body: (
      <>
        Pickle Spec has no account and no hosted service, and keeps runs on your
        computer by default. A run leaves it when you export it with{' '}
        <code>pickle export</code>, or when CI uploads it: the generated GitHub
        workflow uploads reports, a run archive, and the Execution cache to
        GitHub Actions.
      </>
    ),
  },
]

const modelInput: string[] = [
  'The step text as written, with its data table or doc string, in the prompt. Recognized navigation steps run directly, without a model.',
  'Scenario Outline values, because they are part of the expanded step.',
  'Page context that the browser library (Stagehand) adds, such as a DOM and accessibility tree.',
  'With pickle explore --changed-since, the names of up to 50 files changed since the git ref (paths only, never their content), as a focus hint.',
]

const modelFacts: Fact[] = [
  {
    title: 'Screenshots',
    body: 'Pickle Spec does not ask for screenshots in its model calls on the web.',
  },
  {
    title: 'Where the call runs',
    body: 'The browser library (Stagehand) makes the model call from inside the browser session. With Browserbase, that is on Browserbase.',
  },
  {
    title: 'Your key, your provider',
    body: 'OpenAI, Anthropic, Google, Groq, or Cerebras, with a key you provide. Pickle Spec has no model service of its own.',
  },
  {
    title: 'Replay',
    body: (
      <>
        <code>--cache-only</code> never calls a model: a cache miss fails the
        run. Without it, a miss or divergence falls back to Adaptive mode, and
        the result says so.
      </>
    ),
  },
  {
    title: 'Mobile',
    body: 'Android and iOS steps compile into a fixed device script. They make no model calls.',
  },
  {
    title: 'Exploring',
    body: 'pickle explore sends the goal, the base URL without credentials or query, one line per earlier action, the titles of findings so far, and with --changed-since the names of up to 50 changed files. Stagehand adds page context, which is sent as it is. Started from Studio or MCP, it needs an explicit confirmation of the model-call budget first.',
  },
  {
    title: 'Writing a Specification in Studio',
    body: 'The built-in author sends your request, the Gherkin language, the base URL without credentials or query, existing Feature titles and step lines, and the open Specification.',
  },
]

const redacted: string[] = [
  'Scenario Outline values become <name> in stored results, errors, and artifact names. A Scenario that leaks one is not cached.',
  'User names, passwords, and token-like query parameters in URLs, in network evidence and step URLs.',
  'Input values in the Execution plan view.',
  'Exploration steps and findings, before they are saved: secret values become <secret:NAME>, and model keys and restored session cookie and storage values become <redacted>.',
  'Known secret values in pickle mcp tool responses: configured model keys, the Browserbase key, and values named in secrets, when they are at least six characters long.',
  'Device logs on mobile, with your own redactions rules. Text redaction requires binary evidence (screenshots, recordings, traces) to be turned off.',
]

const notRedacted: string[] = [
  'What the model sees: step text and page content are sent as they are.',
  'Exports (JSON, NDJSON, HTML, JUnit, Allure, archive) are not scanned for key values.',
  'The pickle mcp log on stderr and adapter output it forwards there. Only tool responses are scanned.',
]

const studioFacts: Fact[] = [
  {
    title: 'Loopback only',
    body: (
      <>
        Studio binds to <code>127.0.0.1</code>. Another host needs{' '}
        <code>--remote &lt;host&gt;</code>, which prints a warning.
      </>
    ),
  },
  {
    title: 'Session token',
    body: 'Every request needs a random session token. Requests from another origin are refused.',
  },
  {
    title: 'Strict responses',
    body: 'A strict content security policy, no framing, no referrer, and no caching.',
  },
  {
    title: 'Git stays yours',
    body: 'Studio can stage and commit, and can open a pull request through the GitHub CLI when you ask. It never runs git push, pull, or fetch.',
  },
]

const outboundRequests: string[] = [
  'The model provider, during Adaptive runs, during an exploration (pickle explore, Studio Explore, or the MCP start_exploration tool), and when Studio writes a Specification.',
  'Your application, while a Scenario runs or an exploration drives it. pickle explore refuses a base URL that is not a loopback address unless you pass --allow-remote. Studio and MCP refuse it with no override.',
  'Browserbase, or the CDP endpoint you configure, when a profile uses one.',
  'Your base URL, when pickle init suggests a first assertion and when pickle doctor checks that it is reachable.',
  'GitHub, through the GitHub CLI, when you open a pull request from Studio.',
  "GitHub's REST API, only when you run pickle report github --comment in GitHub Actions on a pull request, using the GITHUB_TOKEN from the job environment. The token is never stored.",
  'The npm registry, only when you run pickle doctor --check-updates: one request for the latest @pickle-spec/cli version, to npm_config_registry if set or registry.npmjs.org otherwise, with no credentials and no retries. Plain pickle doctor and the MCP readiness check never make it.',
]

export const metadata: Metadata = {
  title: 'Security and data',
  description:
    'What Pickle Spec stores on your computer, what it sends to a model provider or remote browser, and what it redacts.',
  alternates: { canonical: '/security' },
}

function FactGrid({ facts }: { facts: Fact[] }) {
  return (
    <div className="page-grid page-grid-3">
      {facts.map((fact) => (
        <article className="page-card" key={fact.title}>
          <h3 className="page-card-title">{fact.title}</h3>
          <p className="page-card-copy">{fact.body}</p>
        </article>
      ))}
    </div>
  )
}

function FactList({ items, muted }: { items: string[]; muted?: boolean }) {
  return (
    <ul className={muted ? 'page-list is-muted' : 'page-list'}>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
}

export default function SecurityPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <section className="container page-hero">
        <span className="section-tag">Trust</span>
        <h1 className="page-title">Security and data</h1>
        <p className="page-lead">
          Pickle Spec runs on your computer or your CI runner. This page lists
          what it stores, what it sends to a model provider or a remote browser,
          and what it redacts.
        </p>
        <p className="page-meta">
          Checked against the source on 5 December 2026.
        </p>
      </section>

      <section className="container page-section" aria-labelledby="local">
        <span className="section-tag">Local</span>
        <h2 className="chapter-heading" id="local">
          What stays on your computer
        </h2>
        <FactGrid facts={localData} />
      </section>

      <section className="container page-section" aria-labelledby="model">
        <span className="section-tag">Model provider</span>
        <h2 className="chapter-heading" id="model">
          What an Adaptive run sends to the model
        </h2>
        <div className="page-grid page-grid-2">
          <article className="page-card">
            <h3 className="page-card-title">
              What a web step can send during inference
            </h3>
            <FactList items={modelInput} />
          </article>
          <article className="page-card callout-card">
            <h3 className="page-card-title">Keep secrets out of step text</h3>
            <p className="page-card-copy">
              Step text and Outline values reach the model as written. Redaction
              protects stored results, not model input. Use test accounts and
              test data in Specifications.
            </p>
          </article>
        </div>
        <FactGrid facts={modelFacts} />
      </section>

      <section className="container page-section" aria-labelledby="remote">
        <span className="section-tag">Remote browsers</span>
        <h2 className="chapter-heading" id="remote">
          Browserbase and attached browsers
        </h2>
        <div className="page-grid page-grid-2">
          <article className="page-card">
            <h3 className="page-card-title">Browserbase</h3>
            <p className="page-card-copy">
              The whole browser session runs on Browserbase: the page, the
              evidence it captures, and the model call. The live view in Studio
              calls the Browserbase API with your Browserbase key.
            </p>
          </article>
          <article className="page-card">
            <h3 className="page-card-title">Attached CDP browser</h3>
            <p className="page-card-copy">
              Pickle Spec connects to the <code>cdpUrl</code> you configure.
              Treat a cloud CDP URL as a secret. Error messages show only its
              origin.
            </p>
          </article>
        </div>
      </section>

      <section className="container page-section" aria-labelledby="redaction">
        <span className="section-tag">Redaction</span>
        <h2 className="chapter-heading" id="redaction">
          What is redacted, and what is not
        </h2>
        <div className="page-grid page-grid-2">
          <article className="page-card">
            <h3 className="page-card-title">Redacted</h3>
            <FactList items={redacted} />
          </article>
          <article className="page-card">
            <h3 className="page-card-title">Not redacted</h3>
            <FactList items={notRedacted} muted />
          </article>
        </div>
      </section>

      <section className="container page-section" aria-labelledby="studio">
        <span className="section-tag">Studio</span>
        <h2 className="chapter-heading" id="studio">
          A local server, locked to you
        </h2>
        <div className="page-grid page-grid-2">
          {studioFacts.map((fact) => (
            <article className="page-card" key={fact.title}>
              <h3 className="page-card-title">{fact.title}</h3>
              <p className="page-card-copy">{fact.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="container page-section" aria-labelledby="network">
        <span className="section-tag">Network</span>
        <h2 className="chapter-heading" id="network">
          No telemetry in Pickle Spec
        </h2>
        <p className="body-copy page-intro">
          Pickle Spec&apos;s own code sends no telemetry, analytics, or crash
          reports. Its outbound connections are:
        </p>
        <div className="page-grid page-grid-2">
          <article className="page-card">
            <FactList items={outboundRequests} />
          </article>
          <article className="page-card">
            <h3 className="page-card-title">Dependencies</h3>
            <p className="page-card-copy">
              This covers Pickle Spec&apos;s code. Libraries it uses, such as
              Stagehand for the web and agent-device for mobile, have their own
              behaviour. Read their documentation for how they handle data.
            </p>
          </article>
        </div>
      </section>

      <section
        className="container page-section page-cta"
        aria-labelledby="report"
      >
        <span className="section-tag">Report a problem</span>
        <h2 className="chapter-heading" id="report">
          Found a security issue?
        </h2>
        <p className="body-copy page-intro">
          A private reporting channel is not set up yet. Do not post details of
          a vulnerability in a public issue. Open an issue that asks for a
          private contact, and leave the details out.
        </p>
        <div className="page-actions">
          <a
            href={`${repoUrl}/issues/new`}
            className="btn btn-primary"
            target="_blank"
            rel="noopener noreferrer"
          >
            Ask for a private contact
          </a>
          <Link href="/docs/guides/studio" className="btn btn-secondary">
            Studio guide
          </Link>
        </div>
      </section>
    </main>
  )
}

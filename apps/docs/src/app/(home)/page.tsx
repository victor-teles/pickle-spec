import type { Metadata } from 'next'
import Image from 'next/image'
import pickleHero from '../../../../../assets/brand/pickle-hero.webp'
import { PickleMark } from '@/components/pickle-mark'
import { HomeMotion } from './home-motion'

// Copy on this page is the public claim surface. Keep every capability
// statement in line with docs/capability-status.md; planned work says planned.

// The entrance and scroll reveals start hidden and need JavaScript to finish.
const noScriptStyles = `.ph .hero-line, .ph .hero-lead, .ph .hero-actions, .ph .hero-glow,
.ph .hero-illustration, .ph .reveal-feature, .ph .gherkin-line, .ph .log-line,
.ph .reveal-tool, .ph .fb-co-err { opacity: 1; transform: none; transition: none; }
.ph .fb-co-err { color: var(--fail-checkout-ink); }`

// The review illustrations show the same Swag Store checkout Specification
// as the agent section: first as an approved pull request, then as a CI run.
const reviewSpecLines = [
  ['Feature', ': Backpack checkout'],
  ['Scenario', ': Standard customer order'],
  ['Given', ' I am on Swag Store login'],
  ['When', ' I sign in with "standard_user"'],
  ['And', ' I add "Trail Backpack" to cart'],
  ['When', ' I click "Finish"'],
  ['Then', ' "Checkout: Complete!" visible'],
]

const reviewCiSteps = reviewSpecLines
  .slice(2)
  .map(([keyword, text]) => `${keyword}${text}`)

// Quoted step values render in the Gherkin string colour.
function GherkinText({ text }: { text: string }) {
  return text.split(/("[^"]*")/).map((part, index) =>
    part.startsWith('"') ? (
      <span className="illus-str" key={index}>
        {part}
      </span>
    ) : (
      part
    ),
  )
}

export const metadata: Metadata = {
  title: {
    absolute:
      'Pickle Spec — End-to-end tests your agent writes and you can actually read',
  },
  description:
    'Open-source, local-first end-to-end testing for coding agents and the people reviewing their work.',
  alternates: { canonical: '/' },
}

export default function HomePage() {
  return (
    <>
      <main id="main-content" tabIndex={-1}>
        <section className="hero">
          <div className="container hero-content">
            <h1 className="hero-headline">
              <span className="hero-line-mask">
                <span className="hero-line hero-line-1">
                  End-to-end tests your agent
                </span>
              </span>
              <span className="hero-line-mask">
                <span className="hero-line hero-line-2">
                  writes and you can actually read.
                </span>
              </span>
            </h1>
            <p className="hero-lead">
              Pickle Spec is open-source, local-first end-to-end testing for
              coding agents and the people reviewing their work.
            </p>
            <div className="hero-actions">
              <a href="/docs/web/quick-start" className="btn btn-primary">
                Get started
              </a>
              <a
                href="https://github.com/victor-teles/pickle-spec"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                View on GitHub
              </a>
            </div>
          </div>
          <div className="hero-visual-wrap">
            <div className="hero-glow" aria-hidden="true"></div>
            <Image
              src={pickleHero}
              alt=""
              className="hero-illustration"
              width={1160}
              height={360}
              loading="eager"
              sizes="(max-width: 760px) 100vw, 1160px"
            />
          </div>
        </section>

        <section className="container section-agents">
          <h2 className="chapter-heading chapter-heading-tight">
            Built for agents
          </h2>
          <p className="body-copy intro-copy">
            Pickle Spec works with the coding agent you already use, including
            Claude Code, Cursor, and Codex. The agent writes the Specification,
            people review it in plain language, and Pickle runs it against the
            live app.
          </p>
          <div className="feature-grid">
            <article className="feature-card reveal-feature">
              <div className="feature-art" aria-hidden="true">
                <div className="agent-illus">
                  <div className="illus-repo">
                    <div className="illus-repo-bar">
                      <span className="illus-agent-chip">
                        <span className="illus-agent-dot" />
                        Agent
                      </span>
                      <span className="illus-repo-path">
                        features/checkout.feature
                      </span>
                    </div>
                    <div className="illus-repo-tree">
                      <span className="illus-tree-file">src/checkout.ts</span>
                      <span className="illus-tree-file is-active">
                        <PickleMark height={12} />
                        checkout.feature
                      </span>
                    </div>
                    <div className="illus-editor-body">
                      <div className="illus-code-line">
                        <span className="illus-ln">1</span>
                        <span className="illus-code-txt">
                          <span className="illus-kw">Feature</span>: Backpack
                          checkout
                        </span>
                      </div>
                      <div className="illus-code-line">
                        <span className="illus-ln">2</span>
                        <span className="illus-code-txt">
                          {' '}
                          <span className="illus-kw">Scenario</span>: Standard
                          customer order
                        </span>
                      </div>
                      <div className="illus-code-line">
                        <span className="illus-ln">3</span>
                        <span className="illus-code-txt">
                          {' '}
                          <span className="illus-kw">Given</span> I am on Swag
                          Store login
                        </span>
                      </div>
                      <div className="illus-code-line">
                        <span className="illus-ln">4</span>
                        <span className="illus-code-txt">
                          {' '}
                          <span className="illus-kw">When</span> I sign in with{' '}
                          <span className="illus-str">"standard_user"</span>
                        </span>
                      </div>
                      <div className="illus-code-line">
                        <span className="illus-ln">5</span>
                        <span className="illus-code-txt">
                          {' '}
                          <span className="illus-kw">And</span> I add{' '}
                          <span className="illus-str">"Trail Backpack"</span> to
                          cart
                        </span>
                      </div>
                      <div className="illus-code-line">
                        <span className="illus-ln">6</span>
                        <span className="illus-code-txt">
                          {' '}
                          <span className="illus-kw">When</span> I click{' '}
                          <span className="illus-str">"Finish"</span>
                        </span>
                      </div>
                      <div className="illus-code-line">
                        <span className="illus-ln">7</span>
                        <span className="illus-code-txt">
                          {' '}
                          <span className="illus-kw">Then</span>{' '}
                          <span className="illus-str">
                            "Checkout: Complete!"
                          </span>
                          <span className="illus-cursor" />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <h3 className="feature-title">Agent writes</h3>
              <p className="feature-copy">
                The coding agent writes a Gherkin Specification that describes
                the behaviour, in the repository next to the code.
              </p>
            </article>

            <article className="feature-card reveal-feature">
              <div className="feature-art" aria-hidden="true">
                <div className="agent-illus">
                  <div className="illus-pr">
                    <div className="illus-pr-head">
                      <div className="illus-pr-title">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#666666"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <circle cx="18" cy="18" r="3" />
                          <circle cx="6" cy="6" r="3" />
                          <path d="M13 6h3a2 2 0 0 1 2 2v7" />
                          <line x1="6" y1="9" x2="6" y2="21" />
                        </svg>
                        <span>checkout.feature</span>
                      </div>
                      <span className="illus-approved-pill">
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#2f7d24"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        Approved
                      </span>
                    </div>
                    <div className="illus-diff-body">
                      <div className="illus-diff-row">
                        <span className="illus-diff-plus">+</span>
                        <span className="illus-diff-txt">
                          <span className="illus-kw">Feature</span>: Backpack
                          checkout
                        </span>
                      </div>
                      <div className="illus-diff-row">
                        <span className="illus-diff-plus">+</span>
                        <span className="illus-diff-txt">
                          {' '}
                          <span className="illus-kw">Given</span> I am on Swag
                          Store login
                        </span>
                      </div>
                      <div className="illus-diff-row">
                        <span className="illus-diff-plus">+</span>
                        <span className="illus-diff-txt">
                          {' '}
                          <span className="illus-kw">When</span> I sign in with{' '}
                          <span className="illus-str">"standard_user"</span>
                        </span>
                      </div>
                      <div className="illus-diff-row">
                        <span className="illus-diff-plus">+</span>
                        <span className="illus-diff-txt">
                          {' '}
                          <span className="illus-kw">And</span> I add{' '}
                          <span className="illus-str">"Trail Backpack"</span> to
                          cart
                        </span>
                      </div>
                      <div className="illus-diff-row">
                        <span className="illus-diff-plus">+</span>
                        <span className="illus-diff-txt">
                          {' '}
                          <span className="illus-kw">When</span> I click{' '}
                          <span className="illus-str">"Finish"</span>
                        </span>
                      </div>
                      <div className="illus-diff-row">
                        <span className="illus-diff-plus">+</span>
                        <span className="illus-diff-txt">
                          {' '}
                          <span className="illus-kw">Then</span>{' '}
                          <span className="illus-str">
                            "Checkout: Complete!"
                          </span>{' '}
                          visible
                        </span>
                      </div>
                    </div>
                    <div className="illus-pr-foot">
                      <span className="illus-reviewer">
                        <span className="illus-avatar">
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                            <circle cx="12" cy="7" r="4" />
                          </svg>
                        </span>
                        Plain-language diff
                      </span>
                      <span className="illus-diff-stat">+6 lines</span>
                    </div>
                  </div>
                </div>
              </div>
              <h3 className="feature-title">People review</h3>
              <p className="feature-copy">
                The Specification lives in Git as a plain .feature file.
                Reviewers can read the behaviour without opening generated test
                code.
              </p>
            </article>

            <article className="feature-card reveal-feature">
              <div className="feature-art" aria-hidden="true">
                <div className="agent-illus">
                  <div className="illus-browser">
                    <div className="illus-browser-bar">
                      <div className="illus-dots">
                        <span className="illus-dot illus-dot-r" />
                        <span className="illus-dot illus-dot-y" />
                        <span className="illus-dot illus-dot-g" />
                      </div>
                      <span className="illus-url">
                        swag-store.local/checkout
                      </span>
                    </div>
                    <div className="illus-browser-screen">
                      <div className="illus-store-meta">
                        <span className="illus-store-name">
                          Swag Store · Trail Backpack
                        </span>
                        <span className="illus-store-status">
                          Checkout: Complete!
                        </span>
                      </div>
                      <span className="illus-store-badge">
                        <svg
                          width="9"
                          height="9"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#2f7d24"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        visible
                      </span>
                    </div>
                  </div>

                  <div className="illus-cli">
                    <div className="illus-cli-bar">
                      <span>local CLI</span>
                      <PickleMark height={12} />
                    </div>
                    <div className="illus-cli-body">
                      <div className="illus-cli-line illus-cli-cmd">
                        $ pickle run features/checkout.feature
                      </div>
                      <div className="illus-cli-line">
                        <span className="illus-cli-ok">✓</span>When I click
                        "Finish"
                      </div>
                      <div className="illus-cli-line">
                        <span className="illus-cli-ok">✓</span>Then "Checkout:
                        Complete!" visible
                      </div>
                      <div className="illus-cli-summary">
                        <span>✓ 1 passed</span>
                        <span className="illus-cli-mode">browser · local</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <h3 className="feature-title">Runs locally</h3>
              <p className="feature-copy">
                Pickle runs the Specification against the live app in a real
                browser, then reports the result from the same local CLI.
              </p>
            </article>
          </div>
        </section>

        <section className="container section-spec">
          <span className="section-tag">Specification first</span>
          <h2 className="chapter-heading">Specifications that stay readable</h2>
          <div className="spec-row">
            <div className="gherkin-card" id="gherkin-card">
              <div className="gherkin-bar">
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#777777"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
                <div className="gherkin-path">
                  <span className="gherkin-dir">features</span>
                  <span className="gherkin-file">
                    checkout<span className="gherkin-ext">.feature</span>
                  </span>
                </div>
              </div>
              <div
                className="gherkin-body"
                role="region"
                aria-label="Gherkin specification example"
              >
                <div className="gherkin-line">
                  <span className="gherkin-num">1</span>
                  <span className="gherkin-code">
                    <span className="gk-kw">Feature</span>: Backpack checkout
                  </span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">2</span>
                  <span className="gherkin-code"></span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">3</span>
                  <span className="gherkin-code">
                    {' '}
                    <span className="gk-kw">Scenario</span>: Standard customer
                    completes a backpack order
                  </span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">4</span>
                  <span className="gherkin-code"></span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">5</span>
                  <span className="gherkin-code">
                    {' '}
                    <span className="gk-kw">Given</span> I am on the Swag Store
                    login page
                  </span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">6</span>
                  <span className="gherkin-code">
                    {' '}
                    <span className="gk-kw">When</span> I sign in with{' '}
                    <span className="gk-str">"standard_user"</span> and{' '}
                    <span className="gk-str">"correct-password"</span>
                  </span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">7</span>
                  <span className="gherkin-code">
                    {' '}
                    <span className="gk-kw">And</span> I add{' '}
                    <span className="gk-str">"Trail Backpack"</span> to the cart
                  </span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">8</span>
                  <span className="gherkin-code">
                    {' '}
                    <span className="gk-kw">When</span> I click{' '}
                    <span className="gk-str">"Finish"</span>
                  </span>
                </div>
                <div className="gherkin-line">
                  <span className="gherkin-num">9</span>
                  <span className="gherkin-code">
                    {' '}
                    <span className="gk-kw">Then</span>{' '}
                    <span className="gk-str">"Checkout: Complete!"</span> should
                    be visible
                  </span>
                </div>
              </div>
            </div>
            <div className="spec-text">
              <p className="body-copy">
                Describe the user journey in Gherkin, not in selectors. The
                agent can write and update it, but the source of truth stays a
                Specification people can read.
              </p>
              <p className="body-copy">
                The Specification lives in your repository, versioned with the
                code it tests.
              </p>
            </div>
          </div>
        </section>

        <section className="container section-review">
          <span className="section-tag">Review</span>
          <h2 className="chapter-heading">Review without reading test code</h2>
          <p className="body-copy intro-copy">
            Generated tests are only useful if someone can tell whether they
            describe the right behaviour. Pickle Spec keeps the review surface
            small and readable.
          </p>
          <div className="review-grid">
            <article className="review-card">
              <div className="review-art" aria-hidden="true">
                <div className="review-illus-stack">
                  <div className="illus-pr">
                    <div className="illus-pr-head">
                      <div className="illus-pr-title">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#666666"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <circle cx="18" cy="18" r="3" />
                          <circle cx="6" cy="6" r="3" />
                          <path d="M13 6h3a2 2 0 0 1 2 2v7" />
                          <line x1="6" y1="9" x2="6" y2="21" />
                        </svg>
                        <span>PR #42 · Add backpack checkout spec</span>
                      </div>
                      <span className="illus-approved-pill">
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#2f7d24"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                        Approved
                      </span>
                    </div>
                    <div className="review-pr-subbar">
                      <span className="review-pr-file">
                        <PickleMark height={12} />
                        <span>features/checkout.feature</span>
                      </span>
                      <span className="review-pr-meta">
                        <span className="review-pr-note">No test code</span>
                        <span className="illus-diff-stat">+7</span>
                      </span>
                    </div>
                    <div className="illus-diff-body">
                      {reviewSpecLines.map(([keyword, text]) => (
                        <div
                          className="illus-diff-row"
                          key={`${keyword}${text}`}
                        >
                          <span className="illus-diff-plus">+</span>
                          <span className="illus-diff-txt">
                            <span className="illus-kw">{keyword}</span>
                            <GherkinText text={text} />
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="illus-pr-foot">
                      <span className="illus-reviewer">
                        <span className="illus-avatar">
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                            <circle cx="12" cy="7" r="4" />
                          </svg>
                        </span>
                        <span>
                          Maya{' '}
                          <span className="review-reviewer-role">
                            · Product
                          </span>
                        </span>
                      </span>
                      <span className="review-comment-chip">
                        Matches checkout flow
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="review-copy-row">
                <h3 className="review-title">Approval without expertise</h3>
                <div className="review-divider" aria-hidden="true"></div>
                <p className="review-copy">
                  A reviewer can approve the behaviour without understanding the
                  generated test implementation.
                </p>
              </div>
            </article>

            <article className="review-card">
              <div className="review-art" aria-hidden="true">
                <div className="review-illus-stack">
                  <div className="review-trace-spec">
                    <div className="review-trace-head">
                      <span className="review-pr-file">
                        <PickleMark height={12} />
                        <span>features/checkout.feature</span>
                      </span>
                      <span className="review-pr-meta">
                        <span className="review-commit-badge">a1c9f4e</span>
                        <span className="illus-approved-pill">
                          <svg
                            width="9"
                            height="9"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="#2f7d24"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                          PR #42
                        </span>
                      </span>
                    </div>
                    <div className="review-trace-snippet">
                      <span className="review-trace-snippet-text">
                        <span className="illus-kw">Scenario</span>: Standard
                        customer order
                      </span>
                      <span className="review-pr-note">Reviewed spec</span>
                    </div>
                  </div>

                  <div className="review-trace-connector">
                    <span className="review-trace-pill">
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#4f9e31"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <line x1="12" y1="5" x2="12" y2="19" />
                        <polyline points="19 12 12 19 5 12" />
                      </svg>
                      same file runs in CI
                    </span>
                  </div>

                  <div className="illus-cli">
                    <div className="illus-cli-bar">
                      <span>CI · main @ a1c9f4e</span>
                      <span className="review-ci-badge">✓ Passed</span>
                    </div>
                    <div className="illus-cli-body">
                      <div className="illus-cli-line illus-cli-cmd">
                        $ pickle run features/checkout.feature
                      </div>
                      {reviewCiSteps.map((step) => (
                        <div className="illus-cli-line" key={step}>
                          <span className="illus-cli-ok">✓</span>
                          {step}
                        </div>
                      ))}
                      <div className="illus-cli-summary">
                        <span>✓ 5/5 steps passed</span>
                        <span className="illus-cli-mode">traced to PR #42</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="review-copy-row">
                <h3 className="review-title">Traceability</h3>
                <div className="review-divider" aria-hidden="true"></div>
                <p className="review-copy">
                  The reviewed Specification is what runs in CI, so the test run
                  traces back to the behaviour the team approved.
                </p>
              </div>
            </article>
          </div>
        </section>

        <section className="container section-runs">
          <span className="section-tag">Runs on its own</span>
          <h2 className="chapter-heading">
            Runs on its own, without burning inference
          </h2>

          <div className="runs-row">
            <div className="run-log-card" id="run-log-card">
              <div className="run-log-bar">
                <div className="run-dots" aria-hidden="true">
                  <span className="run-dot run-dot-1"></span>
                  <span className="run-dot run-dot-2"></span>
                  <span className="run-dot run-dot-3"></span>
                </div>
                <span className="run-title">Run · 2026-05-07T22:02:09Z</span>
              </div>
              <div className="run-log-body">
                <div className="log-line">
                  × Then "Checkout: Complete!" should be visible
                </div>
                <div className="log-line">
                  &nbsp;&nbsp;— Expected "Checkout: Complete!" to be visible.
                  The page still shows "Checkout: Overview" with the message
                  "Payment could not be processed. Please try again."
                </div>
                <div className="log-line">
                  <span className="log-glyph">▸</span>Test results{' '}
                  <span className="log-count">1 failed | 2 passed (3)</span>
                </div>
                <div className="log-line">
                  Rerun failures{' '}
                  <span className="log-cmd">
                    pickle run --rerun &lt;id&gt; --failures
                  </span>
                </div>
              </div>
            </div>
            <div className="runs-text">
              <p className="body-copy">
                After the first Adaptive run resolves the steps, Pickle stores
                the deterministic path that worked. Later runs replay it with
                zero model inference.
              </p>
              <p className="body-copy">
                With --cache-only, a cache miss fails instead of calling a
                model. Every result reports execution mode, cache outcome, and
                inference count.
              </p>
            </div>
          </div>

          <div className="runs-row">
            <div className="failure-card" id="failure-card">
              <div className="failure-left">
                <div>
                  <div className="failure-code-block">
                    <div>Then "Checkout: Complete!" should be visible</div>
                    <div style={{ marginTop: '6px' }}>
                      — Expected "Checkout: Complete!" to be visible.
                    </div>
                  </div>
                  <div className="failure-msg-box">
                    The page still shows "Checkout: Overview" with the message
                    "Payment could not be processed. Please try again."
                  </div>
                </div>
                <div className="failure-bottom-bar">
                  <div className="failure-tabs">
                    <span className="failure-tab">Why it failed</span>
                    <span className="failure-tab">Run log</span>
                  </div>
                  <span className="failed-tag">FAILED</span>
                </div>
              </div>
              <div className="failure-divider" aria-hidden="true"></div>
              <div className="failure-browser">
                <div className="fb-chrome">
                  <div className="fb-dots" aria-hidden="true">
                    <span className="fb-dot"></span>
                    <span className="fb-dot"></span>
                    <span className="fb-dot"></span>
                  </div>
                  <span className="fb-url">swag-store.local/checkout</span>
                </div>
                <div className="fb-appbar">
                  <div className="fb-appbar-left">
                    <PickleMark height={11} />
                    <span>Swag Store</span>
                  </div>
                  <span>Cart (1)</span>
                </div>
                <div className="fb-content">
                  <div className="fb-product">
                    <div className="fb-prod-title">Trail Backpack</div>
                    <div className="fb-prod-price">$29.99</div>
                    <span className="fb-prod-btn">Add to cart</span>
                    <span className="fb-prod-link">Product details</span>
                  </div>
                  <div className="fb-checkout">
                    <div>
                      <div className="fb-co-title">Checkout: Overview</div>
                      <div className="fb-co-err" style={{ marginTop: '6px' }}>
                        Payment could not be processed. Please try again.
                      </div>
                    </div>
                    <span className="fb-co-btn">Finish</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="runs-text">
              <p className="body-copy">Every run shows why it failed.</p>
              <p className="body-copy">
                The failed step, the message, the expected outcome, and the
                screenshot are on one screen. No digging through logs.
              </p>
            </div>
          </div>
        </section>

        <section className="container section-tools">
          <span className="section-tag">Tooling</span>
          <h2 className="chapter-heading">Built for CI and agents</h2>
          <div className="tool-grid" id="tool-grid">
            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>
                CLI
              </h3>
              <p className="tool-copy">
                Everything runs from the same local command line, from init to
                run to reporting.
              </p>
            </article>

            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <polyline points="9 15 11 17 15 13" />
                </svg>
                Specs
              </h3>
              <p className="tool-copy">
                Specifications are plain .feature files in Git, readable in a
                pull request and diffable like code.
              </p>
            </article>

            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="12" y1="18" x2="12" y2="12" />
                  <line x1="9" y1="15" x2="15" y2="15" />
                </svg>
                Init
              </h3>
              <p className="tool-copy">
                One command writes the configuration and a first Specification,
                and can add a GitHub Actions workflow.
              </p>
            </article>

            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
                  <line x1="12" y1="12" x2="12" y2="16" />
                  <line x1="10" y1="14" x2="14" y2="14" />
                </svg>
                Cloud
              </h3>
              <p className="tool-copy">
                A hosted, opt-in companion, planned for a later release.
              </p>
            </article>

            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="4 17 10 11 4 5" />
                  <line x1="12" y1="19" x2="20" y2="19" />
                </svg>
                MCP
              </h3>
              <p className="tool-copy">
                A read-and-run MCP server lets a coding agent list, start,
                follow, and inspect runs without editing specs.
              </p>
            </article>

            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="8 6 2 12 8 18" />
                  <polyline points="14 14 16 16 21 10" />
                </svg>
                Review
              </h3>
              <p className="tool-copy">
                Plain-language specs and per-run failure evidence keep review
                and debugging on one surface.
              </p>
            </article>

            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <line x1="8" y1="21" x2="16" y2="21" />
                  <line x1="12" y1="17" x2="12" y2="21" />
                  <polyline points="10 8 14 10 10 12" />
                </svg>
                Replay
              </h3>
              <p className="tool-copy">
                Resolved steps are stored after the first run and replayed
                deterministically, with zero inference.
              </p>
            </article>

            <article className="tool-card reveal-tool">
              <h3 className="tool-head">
                <svg
                  className="tool-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="4 17 10 11 4 5" />
                  <line x1="16" y1="13" x2="16" y2="19" />
                  <line x1="13" y1="16" x2="19" y2="16" />
                </svg>
                Adapters
              </h3>
              <p className="tool-copy">
                Bring your own execution target when the built-in web and mobile
                adapters do not fit.
              </p>
            </article>
          </div>
        </section>

        <section className="container section-cloud" id="cloud">
          <h2 className="chapter-heading chapter-heading-cloud">
            Pickle Cloud
          </h2>
          <p className="body-copy intro-copy">
            A hosted, opt-in companion to the open-source CLI and Studio.
          </p>
          <div className="planned-card">
            <div className="planned-label">Planned</div>
            <p className="planned-copy">
              Not available yet. Watch the{' '}
              <a
                href="https://github.com/victor-teles/pickle-spec/releases"
                className="planned-link"
                target="_blank"
                rel="noopener noreferrer"
              >
                GitHub releases
              </a>{' '}
              to hear when it ships.
            </p>
          </div>
        </section>

        <section className="container section-closing" id="ask-agent">
          <div className="closing-card">
            <h2 className="chapter-heading">Ask your agent</h2>
            <div className="prompt-box">
              <button
                type="button"
                className="copy-btn"
                id="copy-prompt-btn"
                aria-label="Copy prompt"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="9" width="13" height="13" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </button>
              <span
                className="copy-status"
                id="copy-prompt-status"
                role="status"
              />
              <span id="agent-prompt-text">
                Add Pickle Spec end-to-end tests to this repository. Install it
                with npm install --save-dev @pickle-spec/cli, run npx pickle
                init --yes, register npx pickle mcp as an MCP server, then write
                a Specification in features/ for the main user flow and run it.
              </span>
            </div>
          </div>
        </section>
      </main>
      <noscript>
        <style>{noScriptStyles}</style>
      </noscript>
      <HomeMotion />
    </>
  )
}

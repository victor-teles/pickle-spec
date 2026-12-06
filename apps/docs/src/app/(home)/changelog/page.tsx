import type { Metadata } from 'next'
import { releasesUrl } from '@/lib/site-links'
import { loadReleases } from './releases'

export const metadata: Metadata = {
  title: 'Changelog',
  description: 'Every Pickle Spec release, with its notes from GitHub.',
  alternates: { canonical: '/changelog' },
}

const dateFormat = new Intl.DateTimeFormat('en', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
})

export default async function ChangelogPage() {
  const releases = await loadReleases()
  return (
    <main id="main-content" tabIndex={-1}>
      <section className="container page-hero">
        <span className="section-tag">Changelog</span>
        <h1 className="page-title">What changed</h1>
        <p className="page-lead">
          Release notes for the <code>@pickle-spec/cli</code> package, newest
          first. They come from{' '}
          <a
            className="text-link"
            href={releasesUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub releases
          </a>
          .
        </p>
      </section>

      <section className="container page-section release-section">
        {releases && releases.length > 0 ? (
          <ol className="release-list">
            {releases.map((release) => (
              <li className="release" key={release.url}>
                <div className="release-head">
                  <h2 className="release-version">
                    <a
                      href={release.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {release.version}
                    </a>
                  </h2>
                  <time className="page-meta" dateTime={release.publishedAt}>
                    {dateFormat.format(new Date(release.publishedAt))}
                  </time>
                  {release.prerelease ? (
                    <span className="section-tag">Pre-release</span>
                  ) : null}
                </div>
                <div
                  className="release-body"
                  dangerouslySetInnerHTML={{ __html: release.notesHtml }}
                />
              </li>
            ))}
          </ol>
        ) : (
          <div className="page-card">
            <h2 className="page-card-title">Release notes are unavailable</h2>
            <p className="page-card-copy">
              GitHub could not be reached when this page was built. Read the
              notes on{' '}
              <a
                className="text-link"
                href={releasesUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                GitHub releases
              </a>
              .
            </p>
          </div>
        )}
      </section>
    </main>
  )
}

import { findNeighbour } from 'fumadocs-core/page-tree'
import Link from 'next/link'
import { source } from '@/lib/source'

function Arrow({ direction }: { direction: 'previous' | 'next' }) {
  return (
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
      {direction === 'previous' ? (
        <>
          <line x1="19" y1="12" x2="5" y2="12" />
          <polyline points="12 19 5 12 12 5" />
        </>
      ) : (
        <>
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </>
      )}
    </svg>
  )
}

export function DocsPager({ url }: { url: string }) {
  const { previous, next } = findNeighbour(source.getPageTree(), url)
  if (!previous && !next) return null

  return (
    <nav className="article-pager" aria-label="Pagination">
      {previous ? (
        <Link href={previous.url} className="pager-link">
          <span className="pager-dir">Previous</span>
          <span className="pager-title">
            <Arrow direction="previous" />
            {previous.name}
          </span>
        </Link>
      ) : (
        <span aria-hidden="true" />
      )}
      {next ? (
        <Link href={next.url} className="pager-link is-next">
          <span className="pager-dir">Next</span>
          <span className="pager-title">
            {next.name}
            <Arrow direction="next" />
          </span>
        </Link>
      ) : null}
    </nav>
  )
}

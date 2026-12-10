import Link from 'next/link'
import { PickleMark } from '@/components/pickle-mark'
import { licenseUrl, releasesUrl, repoUrl, roadmapUrl } from '@/lib/site-links'

export function SiteFooter() {
  return (
    <footer className="container site-footer">
      <div className="footer-top">
        <p className="footer-headline">
          End-to-end testing for the
          <br />
          agents <span className="footer-underline">you</span> already use.
        </p>
        <PickleMark height={88} className="footer-mark" />
      </div>

      <div className="footer-rule"></div>

      <div className="footer-sitemap">
        <div>
          <p className="footer-desc">
            Local-first end-to-end testing for web apps, with Android and iOS in
            beta.
          </p>
          <span className="mit-badge">MIT</span>
        </div>
        <div>
          <h2 className="footer-col-title">Product</h2>
          <ul className="footer-links">
            <li>
              <Link href="/docs">Docs</Link>
            </li>
            <li>
              <Link href="/compare">Compare</Link>
            </li>
            <li>
              <a href={repoUrl} target="_blank" rel="noopener noreferrer">
                GitHub
              </a>
            </li>
          </ul>
        </div>
        <div>
          <h2 className="footer-col-title">Resources</h2>
          <ul className="footer-links">
            <li>
              <Link href="/changelog">Changelog</Link>
            </li>
            <li>
              <a href={roadmapUrl} target="_blank" rel="noopener noreferrer">
                Roadmap
              </a>
            </li>
            <li>
              <a href={releasesUrl} target="_blank" rel="noopener noreferrer">
                Releases
              </a>
            </li>
          </ul>
        </div>
        <div>
          <h2 className="footer-col-title">Trust</h2>
          <ul className="footer-links">
            <li>
              <Link href="/security">Security and data</Link>
            </li>
            <li>
              <a href={licenseUrl} target="_blank" rel="noopener noreferrer">
                MIT License
              </a>
            </li>
          </ul>
        </div>
      </div>

      <div className="footer-rule"></div>

      <p className="footer-legal">
        © 2026 Pickle Spec contributors. MIT licensed.
      </p>
    </footer>
  )
}

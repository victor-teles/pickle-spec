import Link from 'next/link'
import { PickleMark } from '@/components/pickle-mark'
import { SiteNav } from '@/components/site-nav'

export function SiteHeader() {
  return (
    <header className="container site-header">
      <Link href="/" className="brand" aria-label="Pickle Spec home">
        <PickleMark height={34} className="brand-mark" />
        <span className="brand-wordmark">Pickle Spec</span>
      </Link>
      <SiteNav />
    </header>
  )
}

import { RootProvider } from 'fumadocs-ui/provider/next'
import type { Metadata } from 'next'
import { Arimo, Roboto_Mono } from 'next/font/google'
import type { ReactNode } from 'react'
import { siteUrl } from '@/lib/site-url'
import './global.css'

const arimo = Arimo({
  subsets: ['latin'],
  weight: ['400', '700'],
  variable: '--font-arimo',
})

const robotoMono = Roboto_Mono({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-roboto-mono',
})

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: {
    default: 'Pickle Spec',
    template: '%s | Pickle Spec',
  },
  description:
    'Open-source end-to-end testing with Gherkin Specifications that coding agents write and people review. Adaptive execution, Replay without a model, and a local Studio.',
  openGraph: { siteName: 'Pickle Spec', type: 'website' },
  twitter: { card: 'summary_large_image' },
}

// The marketing pages and the docs share one light brand surface, so the
// theme is fixed instead of following the system preference.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${arimo.variable} ${robotoMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col">
        <RootProvider theme={{ enabled: false }}>{children}</RootProvider>
      </body>
    </html>
  )
}

import { ogSize, renderOgCard } from '@/lib/og-card'

export const alt = 'Pickle Spec: Security and data'
export const size = ogSize
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return renderOgCard({
    eyebrow: 'Security',
    title: 'Security and data',
    subtitle:
      'What stays on your computer, what goes to a model provider, and what Pickle Spec never sends.',
  })
}

import { ogSize, renderOgCard } from '@/lib/og-card'

export const alt = 'Pickle Spec: How Pickle Spec compares'
export const size = ogSize
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return renderOgCard({
    eyebrow: 'Compare',
    title: 'How Pickle Spec compares',
    subtitle:
      'Where Pickle Spec fits, where another tool fits better, and what it does not do yet.',
  })
}

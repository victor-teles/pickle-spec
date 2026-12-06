import { ogSize, renderOgCard } from '@/lib/og-card'

export const alt =
  'Pickle Spec: end-to-end tests your agent writes and you can actually read'
export const size = ogSize
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return renderOgCard({
    eyebrow: 'Open source',
    title: 'End-to-end tests your agent writes and you can actually read.',
    subtitle:
      'Local-first end-to-end testing for coding agents and the people reviewing their work.',
  })
}

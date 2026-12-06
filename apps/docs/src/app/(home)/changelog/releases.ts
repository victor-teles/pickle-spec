import { z } from 'zod'

const releasesApiUrl =
  'https://api.github.com/repos/victor-teles/pickle-spec/releases?per_page=50'

// The fields read from the GitHub "list releases" response.
const gitHubReleasesSchema = z.array(
  z.object({
    tag_name: z.string(),
    name: z.string().nullable(),
    published_at: z.string().nullable(),
    html_url: z.string(),
    body_html: z.string().optional(),
    draft: z.boolean(),
    prerelease: z.boolean(),
  }),
)

export type Release = {
  version: string
  publishedAt: string
  url: string
  // HTML rendered and sanitized by GitHub from the release notes.
  notesHtml: string
  prerelease: boolean
}

// Release notes sit under an h2 per version, so their own headings start at h3.
function nestHeadings(html: string) {
  return html.replaceAll(
    /<(\/?)h([1-6])(?=[\s>])/g,
    (_match, slash: string, level: string) =>
      `<${slash}h${Math.min(Math.max(Number(level) + 1, 3), 6)}`,
  )
}

// Reads published GitHub releases at build time and at most once an hour after
// that. Returns null when GitHub cannot be reached, so the page can link to
// the releases page instead of failing the build.
export async function loadReleases(): Promise<Release[] | null> {
  try {
    const response = await fetch(releasesApiUrl, {
      headers: {
        Accept: 'application/vnd.github.html+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      next: { revalidate: 3600 },
    })
    if (!response.ok) return null
    const parsed = gitHubReleasesSchema.safeParse(await response.json())
    if (!parsed.success) return null
    return parsed.data
      .filter((release) => !release.draft && release.published_at)
      .map((release) => ({
        version: release.name || release.tag_name,
        publishedAt: release.published_at ?? '',
        url: release.html_url,
        notesHtml: nestHeadings(release.body_html ?? ''),
        prerelease: release.prerelease,
      }))
  } catch {
    return null
  }
}

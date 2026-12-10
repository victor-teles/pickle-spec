// Public origin of the site, used for canonical URLs, the sitemap, and Open
// Graph images. Set SITE_URL where the site is deployed, for example
// SITE_URL=https://pickle-spec.example. Local builds fall back to localhost.
export const siteUrl = new URL(process.env.SITE_URL ?? 'http://localhost:3000')

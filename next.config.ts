import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Lets the deploy build into a side dir (.next-build) and atomically swap it
  // into place, so a deploy never rewrites the live .next in place. Defaults to
  // the normal .next everywhere else (dev, local build, runtime `next start`).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  outputFileTracingRoot: process.cwd(),
  // Reads its own font data from disk, so it must not be bundled.
  serverExternalPackages: ['pdfkit'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'cdn.pathao.com' },
      // Daraz / Lazada CDN
      { protocol: 'https', hostname: '*.daraz.com.np' },
      { protocol: 'https', hostname: '*.daraz.com' },
      { protocol: 'https', hostname: '*.lazcdn.com' },
      { protocol: 'https', hostname: '*.slatic.net' },
      { protocol: 'http',  hostname: '185.194.218.69' },
    ],
  },
}

export default nextConfig

/** @type {import('next').NextConfig} */
const path = require('path');
const fs = require('fs');

// ── Single source of truth ───────────────────────────────────────────────────
// Parse the root .env manually so Next.js and FastAPI share the same file.
// Only sets a key if it isn't already in the environment (shell / CI wins).
const rootEnv = path.join(__dirname, '../.env');
if (fs.existsSync(rootEnv)) {
  for (const line of fs.readFileSync(rootEnv, 'utf8').split('\n')) {
    const m = line.match(/^\s*([^#][^=]*?)\s*=\s*(.*?)\s*(?:#.*)?$/);
    if (m && !Object.prototype.hasOwnProperty.call(process.env, m[1])) {
      process.env[m[1]] = m[2];
    }
  }
}

const nextConfig = {
  reactStrictMode: true,
  // Default is 30s without data; local model calls during chat and uploads take longer.
  experimental: { proxyTimeout: 300_000 },
  // Inject BYPASS_AUTH into the Next.js build so the Edge middleware and all
  // client components can read it.  NEXT_PUBLIC_ makes it available in the
  // browser bundle; plain BYPASS_AUTH makes it available in the Edge runtime.
  env: {
    BYPASS_AUTH: process.env.BYPASS_AUTH ?? 'false',
    NEXT_PUBLIC_BYPASS_AUTH: process.env.BYPASS_AUTH ?? 'false',
  },
  async rewrites() {
    // Proxy all backend API calls through Next.js so the browser makes same-origin
    // requests. This avoids cross-origin SameSite cookie issues on Railway where the
    // frontend and API are on different subdomains.
    const api = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    return [{ source: '/proxy/:path*', destination: `${api}/:path*` }];
  },
};
module.exports = nextConfig;

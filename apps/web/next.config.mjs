/** @type {import('next').NextConfig} */
// Static export: every page is client-side (Firebase Auth + fetch to the Render API), so the site is plain
// HTML/JS/CSS in `out/`. That runs on Cloudflare Pages with no Workers runtime, no Vercel code, no Node server.
export default {
  reactStrictMode: true,
  output: "export",
  images: { unoptimized: true },    // next/image optimisation needs a server; none is used today
  experimental: {
    devtoolSegmentExplorer: false,
  },
};

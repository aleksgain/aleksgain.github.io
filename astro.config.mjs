import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { satteri } from '@astrojs/markdown-satteri';

// Fully static: Cloudflare Pages serves dist/. The only thing running on a server
// is services/telemetry-api, and no page depends on it to render.
export default defineConfig({
  site: 'https://alexkri.net',
  integrations: [react()],
  output: 'static',
  // Curly quotes, but `--flags` in posts stay as typed.
  markdown: { processor: satteri({ features: { smartPunctuation: { dashes: false } } }) },
});

import { defineConfig } from 'astro/config';
import tailwind from '@astrojs/tailwind';
import react from '@astrojs/react';

// Fully static: Cloudflare Pages serves dist/. The only thing running on a server
// is services/telemetry-api, and no page depends on it to render.
export default defineConfig({
  site: 'https://alexkri.net',
  integrations: [tailwind(), react()],
  output: 'static',
});

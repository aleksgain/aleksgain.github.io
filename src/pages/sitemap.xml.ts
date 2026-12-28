import type { APIRoute } from 'astro';
import { getPosts } from '../lib/posts';

export const prerender = true;

export const GET: APIRoute = async ({ site }) => {
  const origin = site?.origin ?? 'https://alexkri.net';
  const pages: { url: string; lastmod?: string }[] = [{ url: '/' }, { url: '/wire/' }, { url: '/work/' }, { url: '/resume/' }];

  // Only what I wrote. The wire picks point at other people's articles, and
  // their pages ask search engines not to list them.
  for (const post of await getPosts()) {
    if (post.data.type === 'article') pages.push({ url: `/blog/${post.id}/`, lastmod: post.data.pubDate.toISOString().split('T')[0] });
  }

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages
  .map(
    (page) => `  <url>
    <loc>${origin}${page.url}</loc>${page.lastmod ? `\n    <lastmod>${page.lastmod}</lastmod>` : ''}
  </url>`
  )
  .join('\n')}
</urlset>`;

  return new Response(sitemap, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};

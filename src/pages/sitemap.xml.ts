import type { APIRoute } from 'astro';
import { getPosts } from '../lib/posts';

export const prerender = true;

const today = new Date().toISOString().split('T')[0];

export const GET: APIRoute = async ({ site }) => {
  const origin = site?.origin ?? 'https://alexkri.net';
  const pages = [
    { url: '/', lastmod: today, changefreq: 'daily', priority: 1.0 },
    { url: '/wire', lastmod: today, changefreq: 'daily', priority: 0.9 },
    { url: '/work', lastmod: today, changefreq: 'monthly', priority: 0.85 },
    { url: '/resume', lastmod: today, changefreq: 'monthly', priority: 0.8 },
  ];

  const posts = await getPosts();
  for (const post of posts) {
    pages.push({
      url: `/blog/${post.id}/`,
      lastmod: post.data.pubDate.toISOString().split('T')[0],
      changefreq: post.data.type === 'article' ? 'monthly' : 'yearly',
      priority: post.data.type === 'article' ? 0.8 : 0.6,
    });
  }

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages
  .map(
    (page) => `  <url>
    <loc>${origin}${page.url}</loc>
    <lastmod>${page.lastmod}</lastmod>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>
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

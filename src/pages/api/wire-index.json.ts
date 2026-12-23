import type { APIRoute } from 'astro';
import { getPosts } from '../../lib/posts';

export const prerender = true;

export const GET: APIRoute = async () => {
  const entries = await getPosts();
  const sorted = entries.map((entry) => {
      const rawBody = (entry.body ?? '').replace(/\s+/g, ' ').trim();
      const excerpt =
        entry.data.summary ||
        (rawBody.length > 260 ? `${rawBody.slice(0, 257)}…` : rawBody);

      return {
        slug: entry.id,
        title: entry.data.title,
        category: entry.data.category,
        type: entry.data.type,
        source: entry.data.source,
        sourceUrl: entry.data.sourceUrl ?? null,
        pubDate: entry.data.pubDate.toISOString(),
        tags: entry.data.tags,
        featured: entry.data.featured,
        excerpt,
      };
    });

  return new Response(JSON.stringify(sorted), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};

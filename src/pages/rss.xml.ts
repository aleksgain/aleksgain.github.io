import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { getPosts } from '../lib/posts';

export const prerender = true;

export const GET: APIRoute = async (context) => {
  const entries = await getPosts();
  const latest = entries.slice(0, 50);

  return rss({
    title: 'Alex Gain — DevSecOps Wire & Infrastructure Notes',
    description:
      'Curated Dev, Sec, Ops, Infra, Cloud & AI commentary plus architecture deep dives by Alex Gain.',
    site: context.site ?? 'https://alexkri.net',
    items: latest.map((post) => ({
      title: post.data.title,
      pubDate: post.data.pubDate,
      description:
        post.data.summary ||
        (post.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 320),
      link: `/blog/${post.id}/`,
      categories: [post.data.category, ...post.data.tags],
    })),
    customData: '<language>en-us</language>',
  });
};

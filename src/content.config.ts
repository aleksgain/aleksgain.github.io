import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: z.object({
    title: z.string(),
    pubDate: z.coerce.date(),
    category: z.enum(['Dev', 'Sec', 'Ops', 'Infra', 'Cloud', 'AI']),
    type: z.enum(['wire', 'article']).default('wire'),
    source: z.string().default('Alex Gain'),
    sourceUrl: z.url().optional(),
    summary: z.string().optional(),
    /** Link preview, 1200x630 PNG in public/og. */
    image: z.string().optional(),
    draft: z.boolean().default(false),
    featured: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
  }),
});

export const collections = { blog };

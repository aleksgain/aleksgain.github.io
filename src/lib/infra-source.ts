// Build-time only. Snippets on the site are cut from the real files, so a rename
// in infra/ or services/ fails the build instead of leaving a stale claim online.
import fs from 'node:fs';
import { TOPOLOGY_NODES } from '../data/infrastructure';

/** The block that starts at `start` and ends before the next line at the same indent. */
export function readBlock(file: string, start: string): string {
  const lines = fs.readFileSync(file, 'utf-8').split('\n');
  const from = lines.findIndex((l) => l.trimStart().startsWith(start));
  if (from === -1) throw new Error(`"${start}" not found in ${file}: update src/data/infrastructure.ts`);
  const indent = lines[from].length - lines[from].trimStart().length;
  let to = from + 1;
  while (to < lines.length) {
    const line = lines[to];
    if (line.trim() !== '' && line.length - line.trimStart().length <= indent) {
      if (/^\s*[}\])]/.test(line)) to++;
      break;
    }
    to++;
  }
  return lines
    .slice(from, to)
    .map((l) => l.slice(indent))
    .join('\n')
    .trimEnd();
}

export function topologySnippets(): Record<string, string> {
  return Object.fromEntries(TOPOLOGY_NODES.map((n) => [n.id, readBlock(n.source.file, n.source.start)]));
}

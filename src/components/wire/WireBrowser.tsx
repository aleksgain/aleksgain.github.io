import React, { useEffect, useMemo, useRef, useState } from 'react';

export interface WireEntry {
  slug: string;
  title: string;
  category: 'Dev' | 'Sec' | 'Ops' | 'Infra' | 'Cloud' | 'AI';
  type: 'wire' | 'article';
  source: string;
  sourceUrl: string | null;
  pubDate: string;
  tags: string[];
  featured?: boolean;
  excerpt: string;
}

const CATEGORIES = ['All', 'Dev', 'Sec', 'Ops', 'Infra', 'Cloud', 'AI'] as const;
const PAGE_SIZE = 16;

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function WireBrowser({ initialPosts, totalCount }: { initialPosts: WireEntry[]; totalCount: number }) {
  const [allPosts, setAllPosts] = useState<WireEntry[]>(initialPosts);
  const [indexLoaded, setIndexLoaded] = useState(false);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [kind, setKind] = useState<'all' | 'article' | 'wire'>('all');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedIdx, setSelectedIdx] = useState(-1);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q');
    const cat = params.get('cat');
    const t = params.get('type');
    if (q) setQuery(q);
    if (cat && CATEGORIES.includes(cat as any)) setCategory(cat as any);
    if (t === 'article' || t === 'wire') setKind(t);

    fetch('/api/wire-index.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: WireEntry[] | null) => {
        if (Array.isArray(data) && data.length > 0) {
          setAllPosts(data);
          setIndexLoaded(true);
        }
      })
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allPosts.filter((p) => {
      if (category !== 'All' && p.category !== category) return false;
      if (kind !== 'all' && p.type !== kind) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.excerpt.toLowerCase().includes(q) ||
        p.source.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [allPosts, category, kind, query]);

  const shown = filtered.slice(0, visibleCount);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setSelectedIdx(-1);
  }, [category, kind, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'j') {
        setSelectedIdx((i) => Math.min(shown.length - 1, i + 1));
      } else if (e.key === 'k') {
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && selectedIdx >= 0 && shown[selectedIdx]) {
        window.location.href = `/blog/${shown[selectedIdx].slug}/`;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, selectedIdx]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Filter + Search Control Bar */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 11,
          padding: 14,
          borderRadius: 6,
          background: 'var(--card)',
          border: '1px solid var(--line)',
        }}
      >
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div
            style={{
              flex: '1 1 260px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '7px 10px',
              borderRadius: 4,
              background: 'var(--bg2)',
              border: '1px solid var(--line2)',
            }}
          >
            <span className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>/</span>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Filter ${totalCount} wire picks & articles by keyword, tag, or source…`}
              style={{
                flex: 1,
                border: 0,
                background: 'transparent',
                outline: 'none',
                color: 'var(--ink)',
                fontSize: 13.5,
              }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mono"
                style={{ border: 0, background: 'none', color: 'var(--ink3)', cursor: 'pointer', fontSize: 10.5 }}
              >
                CLEAR
              </button>
            )}
          </div>

          <div style={{ display: 'inline-flex', borderRadius: 4, overflow: 'hidden', border: '1px solid var(--line2)' }}>
            {(['all', 'article', 'wire'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setKind(mode)}
                className="mono"
                style={{
                  cursor: 'pointer',
                  border: 0,
                  padding: '7px 10px',
                  fontSize: 10.5,
                  fontWeight: 600,
                  background: kind === mode ? 'var(--accent)' : 'var(--bg2)',
                  color: kind === mode ? '#111110' : 'var(--ink2)',
                }}
              >
                {mode === 'all' ? 'ALL' : mode === 'article' ? 'ARTICLES' : 'WIRE'}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className="mono"
                style={{
                  cursor: 'pointer',
                  padding: '4px 9px',
                  borderRadius: 4,
                  fontSize: 10.5,
                  fontWeight: 600,
                  border: '1px solid',
                  borderColor: category === c ? 'var(--ink)' : 'var(--line)',
                  background: category === c ? 'var(--ink)' : 'var(--bg2)',
                  color: category === c ? 'var(--bg)' : 'var(--ink2)',
                }}
              >
                {c.toUpperCase()}
              </button>
            ))}
          </div>

          <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink3)' }}>
            {filtered.length} MATCHING {!indexLoaded ? '(LOADING ARCHIVE…)' : '· J/K NAV · / SEARCH'}
          </span>
        </div>
      </div>

      {/* Results List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {shown.map((p, idx) => {
          const isFocused = idx === selectedIdx;
          return (
            <article
              key={p.slug}
              style={{
                padding: '16px 18px',
                borderRadius: 6,
                background: 'var(--card)',
                border: '1px solid',
                borderColor: isFocused ? 'var(--accent)' : p.type === 'article' ? 'var(--line2)' : 'var(--line)',
                borderLeft: p.type === 'article' ? '3px solid var(--accent)' : undefined,
                transition: 'border-color 0.14s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  className="mono"
                  style={{
                    fontSize: 9.5,
                    fontWeight: 600,
                    letterSpacing: '0.07em',
                    padding: '2px 6px',
                    borderRadius: 3,
                    background: 'var(--bg2)',
                    border: '1px solid var(--line2)',
                    color: 'var(--ink2)',
                  }}
                >
                  {p.category.toUpperCase()}
                </span>
                {p.type === 'article' && (
                  <span
                    className="mono"
                    style={{
                      fontSize: 9.5,
                      fontWeight: 600,
                      letterSpacing: '0.07em',
                      padding: '2px 6px',
                      borderRadius: 3,
                      background: 'var(--accent)',
                      color: '#111110',
                    }}
                  >
                    DEEP DIVE
                  </span>
                )}
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink2)' }}>{p.source}</span>
                <span style={{ color: 'var(--ink3)' }}>·</span>
                <time className="mono" style={{ fontSize: 11, color: 'var(--ink3)' }} dateTime={p.pubDate}>
                  {fmtDate(p.pubDate)}
                </time>
                <span style={{ flex: 1 }} />
                {p.sourceUrl && (
                  <a
                    href={p.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mono"
                    style={{ fontSize: 10.5, color: 'var(--ink3)' }}
                  >
                    SOURCE ↗
                  </a>
                )}
              </div>

              <h2
                className={p.type === 'article' ? 'serif' : 'display'}
                style={{
                  margin: '9px 0 0',
                  fontSize: p.type === 'article' ? 25 : 17.5,
                  fontWeight: p.type === 'article' ? 400 : 600,
                  lineHeight: 1.25,
                }}
              >
                <a href={`/blog/${p.slug}/`} style={{ color: 'var(--ink)' }}>
                  {p.title}
                </a>
              </h2>

              <p style={{ margin: '7px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--ink2)' }}>
                {p.excerpt}
              </p>

              {p.tags.length > 0 && (
                <div style={{ marginTop: 10, display: 'flex', gap: 9, flexWrap: 'wrap' }}>
                  {p.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setQuery(tag)}
                      className="mono"
                      style={{
                        cursor: 'pointer',
                        border: 0,
                        background: 'none',
                        padding: 0,
                        fontSize: 11,
                        color: 'var(--ink3)',
                      }}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}

        {shown.length === 0 && (
          <div
            className="mono"
            style={{
              padding: '40px 16px',
              textAlign: 'center',
              color: 'var(--ink3)',
              background: 'var(--card)',
              borderRadius: 6,
              border: '1px solid var(--line)',
            }}
          >
            NO ENTRIES MATCH CURRENT FILTER
          </div>
        )}
      </div>

      {visibleCount < filtered.length && (
        <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 6 }}>
          <button
            type="button"
            onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
            className="mono"
            style={{
              cursor: 'pointer',
              padding: '9px 18px',
              borderRadius: 4,
              background: 'var(--card)',
              border: '1px solid var(--line2)',
              color: 'var(--ink)',
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.05em',
            }}
          >
            LOAD MORE ({filtered.length - visibleCount} REMAINING)
          </button>
        </div>
      )}
    </div>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';

interface WireItem {
  slug: string;
  title: string;
  category: string;
  type: 'wire' | 'article';
  source: string;
  pubDate: string;
  tags: string[];
}

interface CommandItem {
  id: string;
  group: 'Actions' | 'Navigate' | 'Articles & Wire';
  label: string;
  meta: string;
  href?: string;
  onSelect?: () => void;
}

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [wireItems, setWireItems] = useState<WireItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    const onClickTrigger = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-open-cmd]')) {
        setOpen(true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onClickTrigger);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onClickTrigger);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    setTimeout(() => inputRef.current?.focus(), 20);

    if (!loaded) {
      fetch('/api/wire-index.json')
        .then((r) => (r.ok ? r.json() : []))
        .then((data: WireItem[]) => {
          setWireItems(Array.isArray(data) ? data : []);
          setLoaded(true);
        })
        .catch(() => setLoaded(true));
    }
  }, [open, loaded]);

  const staticCommands: CommandItem[] = useMemo(
    () => [
      {
        id: 'act-trace',
        group: 'Actions',
        label: 'Trace my request: edge, tunnel and node',
        meta: 'MEASURED',
        onSelect: () => {
          setOpen(false);
          if (window.location.pathname !== '/') {
            window.location.href = '/?trace=1';
          } else {
            window.dispatchEvent(new CustomEvent('trigger-request-trace'));
          }
        },
      },
      {
        id: 'act-theme',
        group: 'Actions',
        label: 'Switch Theme (Warm Carbon / Raw Paper)',
        meta: 'THEME',
        onSelect: () => {
          window.__toggleTheme?.();
          setOpen(false);
        },
      },
      {
        id: 'act-sidebar',
        group: 'Actions',
        label: 'Toggle Workspace Sidebar',
        meta: '⌘B',
        onSelect: () => {
          window.__toggleSidebar?.();
          setOpen(false);
        },
      },
      {
        id: 'act-email',
        group: 'Actions',
        label: 'Copy email address (alex@alexkri.net)',
        meta: 'CLIPBOARD',
        onSelect: () => {
          navigator.clipboard?.writeText('alex@alexkri.net').catch(() => {});
          setOpen(false);
        },
      },
      { id: 'nav-costs', group: 'Navigate', label: 'What this site costs', meta: '/#costs', href: '/#costs' },
      { id: 'nav-drill', group: 'Navigate', label: 'Last night\'s failure drill', meta: '/#drills', href: '/#drills' },
      { id: 'nav-home', group: 'Navigate', label: '01 · Control Plane & 3D Topology', meta: '/', href: '/' },
      { id: 'nav-wire', group: 'Navigate', label: '02 · DevSecOps Wire & Long-Form Blog', meta: '/wire', href: '/wire' },
      { id: 'nav-work', group: 'Navigate', label: '03 · Architecture Case Studies', meta: '/work', href: '/work' },
      { id: 'nav-resume', group: 'Navigate', label: '04 · Resume / Printable CV', meta: '/resume', href: '/resume' },
      { id: 'nav-rss', group: 'Navigate', label: 'RSS Feed', meta: '/rss.xml', href: '/rss.xml' },
    ],
    []
  );

  const results: CommandItem[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchedStatic = q
      ? staticCommands.filter(
          (c) => c.label.toLowerCase().includes(q) || c.meta.toLowerCase().includes(q)
        )
      : staticCommands;

    const matchedWire: CommandItem[] = wireItems
      .filter((w) => {
        if (!q) return w.type === 'article';
        return (
          w.title.toLowerCase().includes(q) ||
          w.category.toLowerCase().includes(q) ||
          w.source.toLowerCase().includes(q) ||
          w.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .slice(0, q ? 12 : 4)
      .map((w) => ({
        id: `post-${w.slug}`,
        group: 'Articles & Wire',
        label: w.title,
        meta: `${w.type === 'article' ? 'ARTICLE' : w.category.toUpperCase()} · ${w.source}`,
        href: `/blog/${w.slug}/`,
      }));

    return [...matchedStatic, ...matchedWire];
  }, [query, staticCommands, wireItems]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const execute = (item: CommandItem | undefined) => {
    if (!item) return;
    if (item.onSelect) {
      item.onSelect();
    } else if (item.href) {
      setOpen(false);
      window.location.href = item.href;
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: 'rgba(10, 10, 9, 0.78)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '10vh 16px 16px',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 620,
          borderRadius: 6,
          background: 'var(--bg2)',
          border: '1px solid var(--line2)',
          boxShadow: '0 24px 60px rgba(0,0,0,0.55)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <span className="mono" style={{ color: 'var(--accent)', fontSize: 13, fontWeight: 600 }}>
            &gt;_
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(results[activeIndex]);
              }
            }}
            placeholder="Search the DevSecOps Wire, pages or commands..."
            style={{
              flex: 1,
              background: 'transparent',
              border: 0,
              outline: 'none',
              color: 'var(--ink)',
              fontSize: 14,
              fontFamily: 'var(--font-body)',
            }}
          />
          <kbd
            className="mono"
            style={{
              fontSize: 10,
              padding: '2px 5px',
              borderRadius: 3,
              border: '1px solid var(--line2)',
              color: 'var(--ink3)',
            }}
          >
            ESC
          </kbd>
        </div>

        <div style={{ maxHeight: '54vh', overflowY: 'auto', padding: 6 }}>
          {results.length === 0 ? (
            <div
              className="mono"
              style={{ padding: '28px 14px', textAlign: 'center', fontSize: 12, color: 'var(--ink3)' }}
            >
              No matching commands or entries for "{query}"
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === activeIndex;
              const prevGroup = idx > 0 ? results[idx - 1].group : null;
              return (
                <React.Fragment key={item.id}>
                  {item.group !== prevGroup && (
                    <div
                      className="mono"
                      style={{
                        fontSize: 9.5,
                        letterSpacing: '0.12em',
                        color: 'var(--ink3)',
                        padding: '8px 10px 4px',
                      }}
                    >
                      {item.group.toUpperCase()}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => execute(item)}
                    style={{
                      width: '100%',
                      cursor: 'pointer',
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '8px 10px',
                      borderRadius: 4,
                      border: '1px solid',
                      borderColor: isSelected ? 'var(--line2)' : 'transparent',
                      borderLeftColor: isSelected ? 'var(--accent)' : 'transparent',
                      borderLeftWidth: isSelected ? 2 : 1,
                      background: isSelected ? 'var(--card2)' : 'transparent',
                      color: 'var(--ink)',
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13.5,
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.label}
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        color: isSelected ? 'var(--accent)' : 'var(--ink3)',
                        flexShrink: 0,
                      }}
                    >
                      {item.meta}
                    </span>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div
          className="mono"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            padding: '8px 14px',
            borderTop: '1px solid var(--line)',
            fontSize: 10,
            color: 'var(--ink3)',
          }}
        >
          <span>↑↓ NAVIGATE · ↵ SELECT · ESC CLOSE</span>
          <span>{wireItems.length} INDEXED</span>
        </div>
      </div>
    </div>
  );
}

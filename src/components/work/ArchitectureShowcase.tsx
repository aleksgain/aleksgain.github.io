import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { CASE_STUDIES, CLOUD_PLATFORMS, HIGHLIGHT_SKILLS } from '../../data/architecture';

export default function ArchitectureShowcase() {
  const [hoverTag, setHoverTag] = useState<string | null>(null);
  const [lockedTag, setLockedTag] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeFilter = hoverTag ?? lockedTag;

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = gsap.context(() => {
      gsap.from('.arch-card', {
        y: 14,
        opacity: 0,
        duration: 0.4,
        stagger: 0.05,
        ease: 'power2.out',
      });
    }, containerRef);
    return () => ctx.revert();
  }, []);

  const toggleLock = (tag: string) => {
    setLockedTag((prev) => (prev === tag ? null : tag));
  };

  return (
    <div ref={containerRef} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div
        style={{
          padding: 15,
          borderRadius: 6,
          background: 'var(--card)',
          border: '1px solid var(--line)',
          display: 'flex',
          flexDirection: 'column',
          gap: 11,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="mono" style={{ fontSize: 10, letterSpacing: '0.1em', color: 'var(--ink3)' }}>
            HOVER OR CLICK TO CROSS-HIGHLIGHT MATCHING ARCHITECTURE WORK
          </span>
          {lockedTag && (
            <button
              type="button"
              onClick={() => setLockedTag(null)}
              className="mono"
              style={{
                cursor: 'pointer',
                border: 0,
                background: 'none',
                color: 'var(--accent)',
                fontSize: 10.5,
                fontWeight: 600,
              }}
            >
              CLEAR ({lockedTag.toUpperCase()}) ×
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
          {CLOUD_PLATFORMS.map((cloud) => {
            const on = activeFilter === cloud;
            return (
              <button
                key={cloud}
                type="button"
                onMouseEnter={() => setHoverTag(cloud)}
                onMouseLeave={() => setHoverTag(null)}
                onClick={() => toggleLock(cloud)}
                className="mono"
                style={{
                  cursor: 'pointer',
                  padding: '4px 9px',
                  borderRadius: 4,
                  fontSize: 11,
                  fontWeight: 600,
                  border: `1px solid ${on ? 'var(--accent)' : 'var(--line2)'}`,
                  background: on ? 'var(--accent)' : 'var(--bg2)',
                  color: on ? '#111110' : 'var(--ink)',
                }}
              >
                {cloud}
              </button>
            );
          })}
          <span style={{ width: 1, height: 18, background: 'var(--line2)', margin: '0 4px' }} />
          {HIGHLIGHT_SKILLS.map((skill) => {
            const on = activeFilter === skill;
            return (
              <button
                key={skill}
                type="button"
                onMouseEnter={() => setHoverTag(skill)}
                onMouseLeave={() => setHoverTag(null)}
                onClick={() => toggleLock(skill)}
                className="mono"
                style={{
                  cursor: 'pointer',
                  padding: '4px 9px',
                  borderRadius: 4,
                  fontSize: 10.5,
                  border: `1px solid ${on ? 'var(--ink)' : 'var(--line)'}`,
                  background: on ? 'var(--ink)' : 'var(--bg2)',
                  color: on ? 'var(--bg)' : 'var(--ink2)',
                }}
              >
                {skill}
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
        {CASE_STUDIES.map((cs) => {
          const matches =
            !activeFilter ||
            cs.clouds.includes(activeFilter as any) ||
            cs.skills.includes(activeFilter) ||
            cs.certMatches.includes(activeFilter);

          return (
            <article
              key={cs.id}
              className="arch-card"
              style={{
                padding: 19,
                borderRadius: 6,
                background: 'var(--card)',
                border: `1px solid ${activeFilter && matches ? cs.accent : 'var(--line)'}`,
                opacity: matches ? 1 : 0.26,
                transition: 'opacity 0.18s ease, border-color 0.18s ease',
                display: 'flex',
                flexDirection: 'column',
                gap: 11,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div>
                  <div className="mono" style={{ fontSize: 10, letterSpacing: '0.06em', color: 'var(--ink3)' }}>
                    {cs.company.toUpperCase()} · {cs.period}
                  </div>
                  <h2 className="display" style={{ margin: '5px 0 0', fontSize: 18.5, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.25 }}>
                    {cs.title}
                  </h2>
                </div>
                <div
                  style={{
                    textAlign: 'right',
                    padding: '5px 8px',
                    borderRadius: 4,
                    background: 'var(--bg2)',
                    border: `1px solid ${cs.accent}55`,
                    flexShrink: 0,
                  }}
                >
                  <div className="mono" style={{ fontSize: 12, fontWeight: 600, color: cs.accent }}>
                    {cs.impactMetric}
                  </div>
                  <div className="mono" style={{ fontSize: 9, color: 'var(--ink3)' }}>
                    {cs.impactLabel}
                  </div>
                </div>
              </div>

              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: 'var(--ink2)' }}>{cs.summary}</p>

              <ul style={{ margin: 0, paddingLeft: 17, fontSize: 12.5, lineHeight: 1.55, color: 'var(--ink3)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                {cs.architectureDetails.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>

              <div style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--line)', display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {cs.clouds.map((cl) => (
                  <span
                    key={cl}
                    className="mono"
                    style={{
                      fontSize: 9.5,
                      fontWeight: 600,
                      padding: '2px 6px',
                      borderRadius: 3,
                      background: 'var(--bg2)',
                      border: '1px solid var(--line2)',
                      color: 'var(--ink)',
                    }}
                  >
                    {cl}
                  </span>
                ))}
                {cs.skills.map((sk) => (
                  <span
                    key={sk}
                    className="mono"
                    style={{
                      fontSize: 9.5,
                      padding: '2px 6px',
                      borderRadius: 3,
                      background: 'var(--bg2)',
                      border: '1px solid var(--line)',
                      color: 'var(--ink3)',
                    }}
                  >
                    {sk}
                  </span>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

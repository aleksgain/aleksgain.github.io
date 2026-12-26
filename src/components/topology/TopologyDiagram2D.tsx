import React, { useState } from 'react';
import { TOPOLOGY_NODES, type TopologyNodeId } from '../../data/infrastructure';
import type { HealthMap } from '../../lib/health';
import type { TelemetryState } from '../../lib/telemetry';

interface Props {
  selectedId: TopologyNodeId;
  activeTraceNode: TopologyNodeId | null;
  telemetry: TelemetryState;
  health: HealthMap;
  onSelect: (id: TopologyNodeId) => void;
}

const MONO = 'var(--font-mono)';

const BOXES: { id: TopologyNodeId; x: number; y: number; w: number; h: number; tag: string; title: string; sub: string; accent: string }[] = [
  { id: 'visitor', x: 28, y: 190, w: 150, h: 88, tag: 'CLIENT', title: 'Your browser', sub: 'Runs the UI', accent: 'var(--ink2)' },
  { id: 'cloudflare-edge', x: 252, y: 190, w: 150, h: 88, tag: 'EDGE', title: 'Cloudflare', sub: 'DNS · TLS', accent: 'var(--accent)' },
  { id: 'pages', x: 484, y: 84, w: 150, h: 88, tag: 'STATIC SITE', title: 'Pages', sub: 'alexkri.net', accent: 'var(--accent)' },
  { id: 'edge-worker', x: 484, y: 190, w: 150, h: 88, tag: 'BACKEND 1', title: 'Worker', sub: 'edge.alexkri.net', accent: 'var(--edge)' },
  { id: 'cf-tunnel', x: 484, y: 296, w: 150, h: 88, tag: 'TUNNEL', title: 'cloudflared', sub: 'api.alexkri.net', accent: 'var(--cyan)' },
  { id: 'node-gcp', x: 794, y: 84, w: 176, h: 88, tag: 'STANDBY', title: 'Cloud Run', sub: 'same Go API', accent: 'var(--gcp)' },
  { id: 'node-oci', x: 794, y: 296, w: 176, h: 88, tag: 'BACKEND 2', title: 'The server', sub: 'Go API · metrics', accent: 'var(--green)' },
  { id: 'github', x: 484, y: 500, w: 150, h: 88, tag: 'SOURCE', title: 'GitHub', sub: 'code and posts', accent: 'var(--ink3)' },
];

/** How releases travel. The server's line points at GitHub: it asks, nobody can push to it. */
const RELEASES: { end: TopologyNodeId; d: string; label: string; lx: number; ly: number }[] = [
  { end: 'pages', d: 'M 634 524 L 648 524 L 648 128 L 634 128', label: 'MERGE', lx: 648, ly: 430 },
  { end: 'edge-worker', d: 'M 634 524 L 648 524 L 648 234 L 634 234', label: '', lx: 0, ly: 0 },
  { end: 'node-gcp', d: 'M 634 544 L 676 544 L 676 152 L 794 152', label: 'NO STORED KEY', lx: 736, ly: 152 },
  { end: 'node-oci', d: 'M 882 384 L 882 566 L 634 566', label: 'COLLECTS ITS OWN', lx: 800, ly: 566 },
];

const CONNECTORS: { from: TopologyNodeId; to: TopologyNodeId; d: string; label: string; lx: number; ly: number; color: string; dur: string }[] = [
  { from: 'visitor', to: 'cloudflare-edge', d: 'M 178 234 L 252 234', label: 'HTTPS', lx: 215, ly: 218, color: 'var(--ink2)', dur: '2.6s' },
  { from: 'cloudflare-edge', to: 'pages', d: 'M 402 214 L 443 214 L 443 128 L 484 128', label: 'SITE', lx: 443, ly: 172, color: 'var(--accent)', dur: '2.2s' },
  { from: 'cloudflare-edge', to: 'cf-tunnel', d: 'M 402 254 L 443 254 L 443 340 L 484 340', label: 'API', lx: 443, ly: 298, color: 'var(--cyan)', dur: '2.4s' },
  { from: 'cloudflare-edge', to: 'edge-worker', d: 'M 402 234 L 484 234', label: 'API', lx: 443, ly: 234, color: 'var(--edge)', dur: '2.0s' },
  { from: 'visitor', to: 'node-gcp', d: 'M 103 190 L 103 -8 L 674 -8 L 674 128 L 794 128', label: 'WITHOUT CLOUDFLARE', lx: 440, ly: -8, color: 'var(--gcp)', dur: '4s' },
  { from: 'cf-tunnel', to: 'node-oci', d: 'M 634 340 L 794 340', label: 'DIALS OUT', lx: 726, ly: 340, color: 'var(--green)', dur: '2.8s' },
];

export default function TopologyDiagram2D({ selectedId, activeTraceNode, telemetry, health, onSelect }: Props) {
  const [hoveredId, setHoveredId] = useState<TopologyNodeId | null>(null);
  const answering: (TopologyNodeId | false)[] = [telemetry.edge.phase === 'live' && 'edge-worker', telemetry.phase === 'live' && 'node-oci', telemetry.gcp.phase === 'live' && 'node-gcp'];
  const isUp = (id: TopologyNodeId) => (health[id] ?? 'up') === 'up';
  const ociSelected = selectedId === 'oci-vcn' || activeTraceNode === 'oci-vcn';

  const interactive = (id: TopologyNodeId, label: string) => ({
    role: 'button',
    tabIndex: 0,
    'aria-label': `Inspect ${label}`,
    onClick: () => onSelect(id),
    onMouseEnter: () => setHoveredId(id),
    onMouseLeave: () => setHoveredId(null),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect(id);
      }
    },
    style: { cursor: 'pointer' },
  });

  return (
    <div
      style={{ width: '100%', height: '100%', minHeight: 380, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '10px 10px 8px', background: 'var(--bg2)' }}
    >
      <svg viewBox="0 -24 1020 644" aria-label="alexkri.net architecture: a static site and two backends behind the Cloudflare edge, a third at Google beside it, and GitHub below, which releases all of them" style={{ width: '100%', height: 'auto', maxHeight: 560, display: 'block', userSelect: 'none' }}>
        <defs>
          <pattern id="lc-grid" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.9" fill="var(--grid-dot)" />
          </pattern>
          {(['dim', 'accent'] as const).map((k) => (
            <marker key={k} id={`arrow-${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 1 L 7 4 L 0 7 z" fill={k === 'dim' ? 'var(--ink3)' : 'var(--accent)'} />
            </marker>
          ))}
        </defs>
        <rect y="-24" width="1020" height="644" fill="url(#lc-grid)" rx="4" />

        <rect x="228" y="18" width="430" height="432" rx="5" fill="none" stroke="var(--line2)" strokeDasharray="4 4" />
        <text x="242" y="40" fill="var(--ink3)" fontSize="10" fontFamily={MONO} letterSpacing="0.8">CLOUDFLARE · EVERY LOCATION</text>
        <text x="484" y="66" fill="var(--ink2)" fontSize="10" fontFamily={MONO}>NEED NO SERVER</text>

        <rect x="690" y="18" width="314" height="186" rx="5" fill="none" stroke="var(--line2)" />
        <text x="706" y="42" fill="var(--ink)" fontSize="10" fontWeight="600" fontFamily={MONO} letterSpacing="0.6">GOOGLE CLOUD · US EAST</text>
        <text x="706" y="62" fill="var(--ink3)" fontSize="10" fontFamily={MONO}>ASLEEP UNTIL CALLED</text>

        <g {...interactive('oci-vcn', 'OCI network')}>
          <rect x="690" y="222" width="314" height="228" rx="5" fill="var(--card)" fillOpacity="0.38" stroke={ociSelected ? 'var(--accent)' : hoveredId === 'oci-vcn' ? 'var(--ink2)' : 'var(--line2)'} strokeWidth={ociSelected ? 1.75 : 1} />
          <text x="706" y="246" fill={ociSelected ? 'var(--accent)' : 'var(--ink)'} fontSize="10" fontWeight="600" fontFamily={MONO} letterSpacing="0.6">OCI FRANKFURT · ALWAYS FREE</text>
          <text x="706" y="266" fill="var(--ink3)" fontSize="10" fontFamily={MONO}>0 INGRESS RULES · OUTBOUND ONLY</text>
        </g>

        <rect x="228" y="474" width="776" height="130" rx="5" fill="none" stroke="var(--line2)" strokeDasharray="4 4" />
        <text x="242" y="497" fill="var(--ink3)" fontSize="10" fontFamily={MONO} letterSpacing="0.8">HOW CHANGES GET HERE</text>
        <text x="242" y="516" fill="var(--ink2)" fontSize="10" fontFamily={MONO}>NO VISITOR COMES THIS WAY</text>

        {RELEASES.map((r) => {
          const hot = [selectedId, hoveredId].some((id) => id === 'github' || id === r.end);
          const w = r.label.length * 6 + 12;
          return (
            <g key={r.end}>
              <path d={r.d} fill="none" stroke={hot ? 'var(--accent)' : 'var(--ink3)'} strokeOpacity={hot ? 1 : 0.6} strokeWidth="1.2" strokeDasharray="6 4" markerEnd={`url(#arrow-${hot ? 'accent' : 'dim'})`} />
              {r.label && (
                <>
                  <rect x={r.lx - w / 2} y={r.ly - 9} width={w} height={16} rx="2.5" fill="var(--bg2)" stroke={hot ? 'var(--accent)' : 'var(--line)'} strokeWidth="0.75" />
                  <text x={r.lx} y={r.ly + 2.5} textAnchor="middle" fill={hot ? 'var(--ink)' : 'var(--ink3)'} fontSize="9" fontFamily={MONO}>{r.label}</text>
                </>
              )}
            </g>
          );
        })}

        {CONNECTORS.map((c) => {
          const hot = [selectedId, hoveredId, activeTraceNode].some((id) => id === c.from || id === c.to);
          const w = c.label.length * 6 + 12;
          return (
            <g key={c.to}>
              <path d={c.d} fill="none" stroke={hot ? 'var(--accent)' : 'var(--line2)'} strokeWidth={hot ? 1.8 : 1.2} strokeDasharray={isUp(c.to) ? undefined : '3 5'} markerEnd={`url(#arrow-${hot ? 'accent' : 'dim'})`} />
              {isUp(c.to) && !(c.to === 'node-gcp' && telemetry.gcp.phase !== 'live' && activeTraceNode !== 'node-gcp') && (
                <rect className="topo-packet" width="5" height="5" x="-2.5" y="-2.5" fill={hot ? 'var(--accent)' : c.color}>
                  <animateMotion dur={c.dur} repeatCount="indefinite" path={c.d} />
                </rect>
              )}
              <rect x={c.lx - w / 2} y={c.ly - 9} width={w} height={16} rx="2.5" fill="var(--bg2)" stroke={hot ? 'var(--accent)' : 'var(--line)'} strokeWidth="0.75" />
              <text x={c.lx} y={c.ly + 2.5} textAnchor="middle" fill={hot ? 'var(--ink)' : 'var(--ink3)'} fontSize="9" fontFamily={MONO}>{c.label}</text>
            </g>
          );
        })}

        {BOXES.map((b) => {
          const active = selectedId === b.id || activeTraceNode === b.id;
          return (
            <g key={b.id} {...interactive(b.id, b.title)}>
              <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="4" fill={active ? 'var(--card2)' : 'var(--card)'} stroke={active ? 'var(--accent)' : hoveredId === b.id ? 'var(--ink2)' : 'var(--line2)'} strokeWidth={active ? 1.8 : 1} />
              <rect x={b.x} y={b.y} width={b.w} height="3.5" rx="1" fill={active ? 'var(--accent)' : isUp(b.id) ? b.accent : 'var(--ink3)'} />
              <text x={b.x + 12} y={b.y + 23} fill={active ? 'var(--accent)' : 'var(--ink3)'} fontSize="9.5" fontWeight="600" fontFamily={MONO}>{b.tag}</text>
              <text x={b.x + 12} y={b.y + 47} fill="var(--ink)" fontSize="14" fontWeight="600" fontFamily="var(--font-display)">{b.title}</text>
              <text x={b.x + 12} y={b.y + 68} fill="var(--ink2)" fontSize="10.5" fontFamily={MONO}>{health[b.id] === 'down' ? 'OFFLINE' : b.sub}</text>
              {answering.includes(b.id) && (
                <>
                  <circle cx={b.x + b.w - 14} cy={b.y + 20} r="3.5" fill="var(--green)" />
                  <title>This answered your last request</title>
                </>
              )}
            </g>
          );
        })}
      </svg>

      <div className="mono" style={{ marginTop: 6, padding: '0 6px', display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', fontSize: 10, color: 'var(--ink3)' }}>
        <span>{TOPOLOGY_NODES.length} MODULES · CLICK TO INSPECT</span>
        <span>
          <span style={{ color: 'var(--green)' }}>●</span> ANSWERED YOUR LAST REQUEST
        </span>
      </div>
    </div>
  );
}

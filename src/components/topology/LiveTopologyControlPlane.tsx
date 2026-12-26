import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import TopologyDiagram2D from './TopologyDiagram2D';
import {
  TOPOLOGY_EDGES,
  TOPOLOGY_NODES,
  type TopologyNodeId,
  type TopologyNodeSpec,
} from '../../data/infrastructure';
import { PROVIDERS, format, monthly, spendOf } from '../../lib/costs';
import { topologyHealth, type HealthMap } from '../../lib/health';
import { ageLabel, formatDuration, statusLabel } from '../../lib/telemetry';
import { runTrace, type TraceHop, type TraceResult } from '../../lib/trace';
import { useEvidence } from '../../lib/useEvidence';
import { useTelemetry } from '../../lib/useTelemetry';

interface ProjectedLabel {
  id: TopologyNodeId;
  x: number;
  y: number;
  visible: boolean;
}

function Sparkline({ values, color }: { values: number[]; color: string }) {
  if (!values.length) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  const pts = values
    .map((v, i) => {
      const x = (i / Math.max(values.length - 1, 1)) * 100;
      const y = 24 - ((v - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox="0 0 100 26" style={{ width: '100%', height: 26, overflow: 'visible' }} aria-hidden="true">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="square"
        strokeLinejoin="miter"
        points={pts}
      />
    </svg>
  );
}

function Kpi({
  title,
  value,
  color,
  opacity = 1,
  children,
}: {
  title: string;
  value: string;
  color: string;
  opacity?: number;
  children: React.ReactNode;
}) {
  return (
    <div style={{ padding: 14, borderRadius: 6, background: 'var(--card)', border: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span className="mono" style={{ fontSize: 10, letterSpacing: '0.08em', color: 'var(--ink3)' }}>{title}</span>
        <span className="mono" style={{ fontSize: 20, fontWeight: 600, color, opacity }}>{value}</span>
      </div>
      <div style={{ marginTop: 6, opacity }}>{children}</div>
    </div>
  );
}

function Foot({ children }: { children: React.ReactNode }) {
  return <div className="mono" style={{ fontSize: 10, color: 'var(--ink3)', marginTop: 4 }}>{children}</div>;
}

function TracePath({ title, hops }: { title: string; hops: TraceHop[] | null }) {
  return (
    <div className="mono" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', width: '100%', fontSize: 10 }}>
      <span style={{ fontWeight: 600, color: 'var(--accent)', minWidth: 108 }}>{title}</span>
      {hops === null && <span style={{ color: 'var(--ink2)' }}>no answer, and the other paths did not need it</span>}
      {hops?.map((h) => (
        <span
          key={h.label}
          title={h.derived ? 'Total time minus the other legs' : 'Measured'}
          style={{ padding: '2px 6px', borderRadius: 3, background: 'var(--bg2)', border: '1px solid var(--line)', color: 'var(--ink2)' }}
        >
          {h.label} · {h.derived ? '≈' : ''}
          {h.ms < 0.1 ? '<0.1' : h.ms}ms
        </span>
      ))}
    </div>
  );
}

function Unavailable({ children }: { children: React.ReactNode }) {
  return (
    <div className="mono" style={{ height: 26, display: 'flex', alignItems: 'center', fontSize: 10, color: 'var(--ink3)' }}>
      {children}
    </div>
  );
}

const readTheme = (): 'dark' | 'light' =>
  typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';

/** `snippets` are cut from the real source files at build time. */
export default function LiveTopologyControlPlane({ snippets }: { snippets: Record<string, string> }) {
  const [selectedId, setSelectedId] = useState<TopologyNodeId>('edge-worker');
  const [hoveredId, setHoveredId] = useState<TopologyNodeId | null>(null);
  const telemetry = useTelemetry();
  const snap = telemetry.snapshot;
  const offline = telemetry.phase === 'offline';
  const { data: evidence } = useEvidence();
  const costs = useEvidence().data?.costs;
  const bill = monthly(costs);
  const health = topologyHealth(telemetry, evidence);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [webglReady, setWebglReady] = useState(true);
  const [theme, setTheme] = useState(readTheme);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [tracing, setTracing] = useState(false);
  const [traceResult, setTraceResult] = useState<TraceResult | 'failed' | null>(null);
  const [activeTraceNode, setActiveTraceNode] = useState<TopologyNodeId | null>(null);

  const mountRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<TopologyNodeId>(selectedId);
  const hoveredRef = useRef<TopologyNodeId | null>(hoveredId);
  const traceNodeRef = useRef<TopologyNodeId | null>(activeTraceNode);

  const healthRef = useRef<HealthMap>(health);

  selectedRef.current = selectedId;
  healthRef.current = health;
  hoveredRef.current = hoveredId;
  traceNodeRef.current = activeTraceNode;

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setViewMode('2d');
    }
    const onTheme = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setTheme(detail?.theme === 'light' ? 'light' : 'dark');
    };
    window.addEventListener('theme-change', onTheme);
    return () => window.removeEventListener('theme-change', onTheme);
  }, []);

  const runRequestTrace = useCallback(async () => {
    if (tracing) return;
    setTracing(true);
    setTraceResult(null);
    try {
      const result = await runTrace();
      const path: TopologyNodeId[] = [
        'visitor',
        'cloudflare-edge',
        'pages',
        ...(result.workerHops ? (['cloudflare-edge', 'edge-worker'] as const) : []),
        ...(result.serverHops ? (['cloudflare-edge', 'cf-tunnel', 'node-oci'] as const) : []),
        ...(result.cloudRunHops ? (['visitor', 'node-gcp'] as const) : []),
      ];
      for (const id of path) {
        setActiveTraceNode(id);
        setSelectedId(id);
        await new Promise((r) => setTimeout(r, 270));
      }
      setTraceResult(result);
    } catch {
      setTraceResult('failed');
    } finally {
      setActiveTraceNode(null);
      setTracing(false);
    }
  }, [tracing]);

  useEffect(() => {
    const onTrigger = () => runRequestTrace();
    window.addEventListener('trigger-request-trace', onTrigger);
    if (new URLSearchParams(window.location.search).get('trace') === '1') {
      setTimeout(() => runRequestTrace(), 500);
    }
    return () => window.removeEventListener('trigger-request-trace', onTrigger);
  }, [runRequestTrace]);

  // Three.js Swiss Anodized Hardware Isometric Scene
  useEffect(() => {
    if (viewMode !== '3d') return;
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglReady(false);
      setViewMode('2d');
      return;
    }

    const isLight = theme === 'light';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(
      33,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.1,
      100
    );

    const baseTarget = new THREE.Vector3(-0.6, 0.1, 0.9);
    let yaw = 0.62;
    let pitch = 0.54;
    let targetYaw = yaw;
    let targetPitch = pitch;
    // Narrow screens step back so the whole scene still fits.
    const fitRadius = () => 16.5 * Math.max(1, 1.35 / camera.aspect);
    let radius = fitRadius();

    // Warm studio hardware lighting (no blue/indigo tints)
    scene.add(new THREE.AmbientLight(isLight ? 0xffffff : 0xf5f0e6, isLight ? 1.05 : 0.78));
    const keyLight = new THREE.DirectionalLight(0xfff6e8, isLight ? 1.1 : 1.25);
    keyLight.position.set(9, 14, 9);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xd6d2c9, 0.45);
    fillLight.position.set(-10, 6, -8);
    scene.add(fillLight);

    // Drafting hairlines floor grid
    const grid = new THREE.GridHelper(
      22,
      22,
      isLight ? 0xc2bcb0 : 0x35332e,
      isLight ? 0xe0dad0 : 0x201f1c
    );
    grid.position.y = -0.02;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = isLight ? 0.7 : 0.65;
    scene.add(grid);

    const nodeMap = new Map<
      TopologyNodeId,
      { group: THREE.Group; mesh: THREE.Mesh; tint: { color: THREE.Color; live: THREE.Color }[]; baseY: number; spec: TopologyNodeSpec }
    >();
    const pickables: THREE.Object3D[] = [];

    TOPOLOGY_NODES.forEach((spec) => {
      const group = new THREE.Group();
      group.position.set(spec.position[0], spec.position[1], spec.position[2]);

      const geo = new THREE.BoxGeometry(spec.size[0], spec.size[1], spec.size[2]);
      const accentColor = new THREE.Color(spec.accent);
      const isPlatform = spec.id === 'oci-vcn';

      const bodyColor = isLight
        ? isPlatform
          ? 0xe8e3d9
          : 0xfaf8f3
        : isPlatform
          ? 0x181715
          : 0x1f1e1b;

      const mat = new THREE.MeshStandardMaterial({
        color: bodyColor,
        emissive: accentColor,
        emissiveIntensity: isLight ? 0.04 : isPlatform ? 0.04 : 0.1,
        roughness: 0.62,
        metalness: 0.18,
        transparent: isPlatform,
        opacity: isPlatform ? 0.82 : 0.98,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.nodeId = spec.id;
      group.add(mesh);

      const edgesGeo = new THREE.EdgesGeometry(geo);
      const wireMat = new THREE.LineBasicMaterial({
        color: isLight ? (spec.accent === '#eceae4' || spec.accent === '#d6d2c9' ? 0x3a3731 : accentColor) : accentColor,
        transparent: true,
        opacity: isPlatform ? 0.55 : 0.85,
      });
      const wire = new THREE.LineSegments(edgesGeo, wireMat);
      group.add(wire);

      // Everything that loses its color while the part is not known to be up.
      const tint = [mat.emissive, wireMat.color].map((color) => ({ color, live: color.clone() }));

      // Subtle machined indicator strip on top face
      if (!isPlatform) {
        const capGeo = new THREE.BoxGeometry(spec.size[0] * 0.72, 0.045, 0.14);
        const capMat = new THREE.MeshBasicMaterial({ color: accentColor });
        const cap = new THREE.Mesh(capGeo, capMat);
        cap.position.set(0, spec.size[1] / 2 + 0.03, spec.size[2] * 0.28);
        group.add(cap);
        tint.push({ color: capMat.color, live: capMat.color.clone() });
      }

      scene.add(group);
      nodeMap.set(spec.id, { group, mesh, tint, baseY: spec.position[1], spec });
      pickables.push(mesh);
    });

    interface PacketAnim {
      curve: THREE.QuadraticBezierCurve3;
      mesh: THREE.Mesh;
      t: number;
      speed: number;
      to: TopologyNodeId;
      line: THREE.LineBasicMaterial;
      lineOpacity: number;
    }
    const packets: PacketAnim[] = [];

    TOPOLOGY_EDGES.forEach((edge, i) => {
      const fromSpec = TOPOLOGY_NODES.find((n) => n.id === edge.from);
      const toSpec = TOPOLOGY_NODES.find((n) => n.id === edge.to);
      if (!fromSpec || !toSpec) return;

      const p1 = new THREE.Vector3(fromSpec.position[0], fromSpec.position[1] + fromSpec.size[1] * 0.35, fromSpec.position[2]);
      const p2 = new THREE.Vector3(toSpec.position[0], toSpec.position[1] + toSpec.size[1] * 0.35, toSpec.position[2]);
      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      mid.y += 0.65;

      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(28));
      const lineColor = new THREE.Color(isLight && edge.color === '#d6d2c9' ? '#524e46' : edge.color);
      const look = { color: lineColor, transparent: true, opacity: isLight ? 0.55 : 0.48 };
      if (edge.release) {
        scene.add(new THREE.Line(lineGeo, new THREE.LineDashedMaterial({ ...look, dashSize: 0.16, gapSize: 0.13 })).computeLineDistances());
        return;
      }
      const lineMat = new THREE.LineBasicMaterial(look);
      scene.add(new THREE.Line(lineGeo, lineMat));

      const pktGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
      const pktMat = new THREE.MeshBasicMaterial({ color: lineColor });
      const pkt = new THREE.Mesh(pktGeo, pktMat);
      scene.add(pkt);
      packets.push({ curve, mesh: pkt, t: (i * 0.17) % 1, speed: 0.22 + (i % 3) * 0.05, to: edge.to, line: lineMat, lineOpacity: lineMat.opacity });
    });

    const idle = new THREE.Color(isLight ? 0x9a958a : 0x5c5850);
    const isUp = (id: TopologyNodeId) => (healthRef.current[id] ?? 'up') === 'up';

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;

    const getHitNode = (clientX: number, clientY: number): TopologyNodeId | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickables, false);
      if (!hits.length) return null;
      const specific = hits.find((h) => h.object.userData.nodeId !== 'oci-vcn');
      return ((specific ?? hits[0]).object.userData.nodeId as TopologyNodeId) ?? null;
    };

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      moved = false;
      lastX = e.clientX;
      lastY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        targetYaw -= dx * 0.006;
        targetPitch = Math.max(0.28, Math.min(1.05, targetPitch + dy * 0.005));
        lastX = e.clientX;
        lastY = e.clientY;
      } else {
        const hit = getHitNode(e.clientX, e.clientY);
        setHoveredId(hit);
        renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dragging && !moved) {
        const hit = getHitNode(e.clientX, e.clientY);
        if (hit) setSelectedId(hit);
      }
      dragging = false;
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      radius = fitRadius();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let inView = true;
    const io = new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting);
    });
    io.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let frameCount = 0;
    const projVec = new THREE.Vector3();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      if (!inView) return;

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      frameCount++;

      if (!dragging) {
        targetYaw += Math.sin(now * 0.00022) * 0.0002;
      }
      yaw += (targetYaw - yaw) * 0.08;
      pitch += (targetPitch - pitch) * 0.08;

      camera.position.set(
        baseTarget.x + Math.sin(yaw) * Math.cos(pitch) * radius,
        baseTarget.y + Math.sin(pitch) * radius,
        baseTarget.z + Math.cos(yaw) * Math.cos(pitch) * radius
      );
      camera.lookAt(baseTarget);

      const sel = selectedRef.current;
      const hov = hoveredRef.current;
      const trc = traceNodeRef.current;

      nodeMap.forEach((entry, id) => {
        const isActive = id === sel || id === trc;
        const isHov = id === hov;
        const lift = id === 'oci-vcn' ? 0 : isActive ? 0.18 : isHov ? 0.1 : 0;
        entry.group.position.y += (entry.baseY + lift - entry.group.position.y) * 0.14;

        const mat = entry.mesh.material as THREE.MeshStandardMaterial;
        const baseEm = isLight ? 0.03 : id === 'oci-vcn' ? 0.04 : 0.08;
        const targetEmissive = id === trc ? 0.72 : isActive ? 0.34 : isHov ? 0.2 : baseEm;
        entry.tint.forEach(({ color, live }) => color.lerp(isUp(id) ? live : idle, 0.14));
        mat.emissiveIntensity += (targetEmissive - mat.emissiveIntensity) * 0.14;
      });

      packets.forEach((p) => {
        // No traffic is drawn towards something that is not there.
        p.mesh.visible = isUp(p.to);
        p.line.opacity = isUp(p.to) ? p.lineOpacity : 0.15;
        p.t = (p.t + dt * p.speed) % 1;
        p.curve.getPoint(p.t, p.mesh.position);
      });

      renderer.render(scene, camera);

      if (frameCount % 2 === 0) {
        const w = container.clientWidth;
        const h = container.clientHeight;
        const nextLabels: ProjectedLabel[] = TOPOLOGY_NODES.map((spec) => {
          const item = nodeMap.get(spec.id);
          const yPos =
            (item?.group.position.y ?? spec.position[1]) +
            spec.size[1] / 2 +
            (spec.id === 'oci-vcn' ? 0.15 : 0.36);
          // The platform's label sits on its near corner, clear of the nodes on top.
          const platform = spec.id === 'oci-vcn';
          projVec.set(
            spec.position[0] - (platform ? spec.size[0] / 2 : 0),
            yPos,
            spec.position[2] + (platform ? spec.size[2] / 2 : 0)
          );
          projVec.project(camera);
          return {
            id: spec.id,
            x: (projVec.x * 0.5 + 0.5) * w,
            y: (-projVec.y * 0.5 + 0.5) * h,
            visible: projVec.z < 1,
          };
        });
        setLabels(nextLabels);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      renderer.dispose();
    };
  }, [viewMode, theme]);

  const selectedNode = useMemo(
    () => TOPOLOGY_NODES.find((n) => n.id === selectedId) ?? TOPOLOGY_NODES[0],
    [selectedId]
  );

  const isServer = selectedId === 'node-oci';
  const server = evidence?.backends.oci;
  const cloudRun = evidence?.backends.gcp;
  const release = evidence?.releases.find((x) => !x.drill);
  const facts = isServer
    ? [
        server?.tunnel && server.tunnel.locations.length > 0 && `tunnel lands in ${server.tunnel.locations.join(', ')}`,
        server?.tunnel?.rttMs != null && `${server.tunnel.rttMs} ms to the edge`,
        release && `last release ${release.outcome === 'ok' ? 'went fine' : 'rolled back'}, ${formatDuration((Date.now() - Date.parse(release.at)) / 1000)} ago`,
      ].filter(Boolean)
    : selectedId === 'edge-worker'
      ? [
          telemetry.edge.phase === 'live' && `answered you${telemetry.edge.colo ? ` from ${telemetry.edge.colo}` : ''} in ${telemetry.edge.latencyMs} ms`,
          telemetry.edge.phase === 'offline' && 'Offline: the Worker does not answer.',
          server?.up != null && server.since && `sees the server ${server.up ? 'up' : 'down'} for ${formatDuration((Date.now() - Date.parse(server.since)) / 1000)}`,
        ].filter(Boolean)
      : selectedId === 'node-gcp'
        ? [
            telemetry.gcp.phase === 'live' && `answering you in ${telemetry.gcp.latencyMs} ms, because the other two are gone`,
            telemetry.gcp.phase === 'offline' && 'Offline: Cloud Run does not answer.',
            telemetry.gcp.phase === 'standby' && cloudRun?.up != null && cloudRun.since && `on standby, ${cloudRun.up ? 'answers' : 'has not answered'} the Worker's checks for ${formatDuration((Date.now() - Date.parse(cloudRun.since)) / 1000)}`,
          ].filter(Boolean)
        : selectedId === 'github'
          ? ([['Worker', evidence?.backends.edge], ['Server', server], ['Cloud Run', cloudRun]] as const).map(([name, b]) => b?.version && `${name} runs commit ${b.version.slice(0, 7)}`).filter(Boolean)
          : [];

  const memPct =
    snap?.memoryUsedMb != null && snap.memoryTotalMb ? Math.round((snap.memoryUsedMb / snap.memoryTotalMb) * 100) : null;
  const label = statusLabel(telemetry);
  const statusColor = label === 'WORKER + SERVER LIVE' ? 'var(--green)' : label.endsWith('LIVE') || label === 'CONNECTING' ? 'var(--ink3)' : label === 'OFFLINE' ? 'var(--accent)' : 'var(--cyan)';
  const valueOpacity = offline ? 0.55 : 1;

  return (
    <section aria-label="Live control plane">
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.55fr) minmax(300px, 1fr)',
          gap: 14,
          alignItems: 'stretch',
        }}
        className="topo-grid"
      >
        {/* Left: Swiss Instrument 3D / 2D Stage */}
        <div
          style={{
            position: 'relative',
            borderRadius: 6,
            background: 'var(--bg2)',
            border: '1px solid var(--line)',
            overflow: 'hidden',
            minHeight: 430,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* Instrument Header Strip */}
          <div
            style={{
              position: 'relative',
              zIndex: 5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 14px',
              background: 'var(--card)',
              borderBottom: '1px solid var(--line)',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: statusColor,
                  display: 'inline-block',
                }}
              />
              <span className="mono" style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: '0.06em', color: 'var(--ink)' }}>
                SYS.TOPOLOGY
              </span>
              <span
                className="mono"
                style={{
                  fontSize: 9.5,
                  padding: '2px 5px',
                  borderRadius: 3,
                  background: 'var(--bg2)',
                  border: '1px solid var(--line)',
                  color: 'var(--ink3)',
                }}
              >
                {label}{offline ? ` · SERVER ${ageLabel(telemetry).toUpperCase()}` : ''}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                onClick={runRequestTrace}
                disabled={tracing}
                className="mono"
                style={{
                  cursor: tracing ? 'wait' : 'pointer',
                  padding: '5px 10px',
                  borderRadius: 4,
                  fontSize: 10.5,
                  fontWeight: 600,
                  letterSpacing: '0.03em',
                  border: '1px solid var(--accent)',
                  background: 'var(--accent)',
                  color: '#111110',
                }}
              >
                {tracing ? 'TRACING HOPS…' : 'TRACE REQUEST →'}
              </button>

              {webglReady && (
                <div
                  style={{
                    display: 'inline-flex',
                    borderRadius: 4,
                    overflow: 'hidden',
                    border: '1px solid var(--line2)',
                  }}
                >
                  {(['3d', '2d'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setViewMode(m)}
                      className="mono"
                      style={{
                        cursor: 'pointer',
                        border: 0,
                        padding: '5px 8px',
                        fontSize: 10,
                        fontWeight: 600,
                        background: viewMode === m ? 'var(--ink)' : 'var(--bg2)',
                        color: viewMode === m ? 'var(--bg)' : 'var(--ink2)',
                      }}
                    >
                      {m.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 3D Canvas or Flat 2D Lucidchart Schematic */}
          <div style={{ position: 'relative', flex: 1, minHeight: 370 }}>
            {viewMode === '3d' ? (
              <div key="stage-3d" style={{ position: 'absolute', inset: 0 }}>
                <div ref={mountRef} style={{ position: 'absolute', inset: 0 }} />
                <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
                  {labels.map((lbl) => {
                    if (!lbl.visible) return null;
                    const spec = TOPOLOGY_NODES.find((n) => n.id === lbl.id);
                    if (!spec) return null;
                    const active = selectedId === lbl.id || activeTraceNode === lbl.id;
                    return (
                      <button
                        key={lbl.id}
                        type="button"
                        onClick={() => setSelectedId(lbl.id)}
                        className="mono"
                        style={{
                          pointerEvents: 'auto',
                          cursor: 'pointer',
                          position: 'absolute',
                          left: lbl.x,
                          top: lbl.y,
                          transform: 'translate(-50%, -50%)',
                          padding: '2px 6px',
                          borderRadius: 3,
                          fontSize: 9.5,
                          fontWeight: 600,
                          letterSpacing: '0.07em',
                          border: `1px solid ${active ? 'var(--accent)' : 'var(--line2)'}`,
                          background: active ? 'var(--accent)' : 'var(--card)',
                          color: active ? '#111110' : 'var(--ink)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {spec.shortLabel}{health[lbl.id] === 'down' ? ' · OFFLINE' : ''}
                      </button>
                    );
                  })}
                </div>
                <div
                  className="mono"
                  style={{
                    position: 'absolute',
                    left: 12,
                    bottom: 10,
                    fontSize: 9.5,
                    letterSpacing: '0.04em',
                    color: 'var(--ink3)',
                    pointerEvents: 'none',
                  }}
                >
                  DRAG TO ORBIT · CLICK ANY MODULE FOR ITS CODE
                </div>
              </div>
            ) : (
              <div key="stage-2d" style={{ width: '100%', height: '100%' }}>
                <TopologyDiagram2D
                  selectedId={selectedId}
                  activeTraceNode={activeTraceNode}
                  telemetry={telemetry}
                  health={health}
                  onSelect={setSelectedId}
                />
              </div>
            )}
          </div>

          {/* Live Trace Timeline Strip */}
          {traceResult && (
            <div
              style={{
                padding: '9px 14px',
                borderTop: '1px solid var(--line)',
                background: 'var(--card)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              {traceResult === 'failed' ? (
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink2)' }}>
                  Trace failed: this browser could not reach the site.
                </span>
              ) : (
                <>
                  <TracePath title={`SITE PATH${traceResult.pop ? ` · ${traceResult.pop}` : ''}`} hops={traceResult.staticHops} />
                  <TracePath title="WORKER" hops={traceResult.workerHops} />
                  <TracePath title="SERVER" hops={traceResult.serverHops} />
                  <TracePath title="CLOUD RUN" hops={traceResult.cloudRunHops} />
                </>
              )}
            </div>
          )}
        </div>

        {/* Right: Precision Hardware Inspector Drawer */}
        <aside
          style={{
            borderRadius: 6,
            background: 'var(--card)',
            border: '1px solid var(--line)',
            padding: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
            <span
              className="mono"
              style={{
                fontSize: 10,
                fontWeight: 600,
                letterSpacing: '0.08em',
                padding: '2px 7px',
                borderRadius: 3,
                background: 'var(--bg2)',
                color: 'var(--accent)',
                border: '1px solid var(--line2)',
              }}
            >
              {selectedNode.layer.toUpperCase()} MODULE
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--green)', fontWeight: 600 }}>
              {selectedId === 'visitor' ? '' : selectedId === 'github' ? 'FREE FOR PUBLIC REPOS' : 'FREE TIER'}
            </span>
          </div>

          <div>
            <h2 className="display" style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em', color: 'var(--ink)' }}>
              {selectedNode.label}
            </h2>
            <div className="mono" style={{ fontSize: 11, color: 'var(--ink3)', marginTop: 3 }}>
              {selectedNode.subtitle}
            </div>
          </div>

          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.58, color: 'var(--ink2)' }}>
            {selectedNode.description}
          </p>

          <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: 'var(--ink2)', paddingLeft: 10, borderLeft: '2px solid var(--accent)' }}>
            <strong style={{ color: 'var(--ink)' }}>If it fails:</strong> {selectedNode.ifLost}
          </p>

          {(isServer || facts.length > 0) && (
            <div
              className="mono"
              style={{ padding: '8px 10px', borderRadius: 4, background: 'var(--bg2)', border: '1px solid var(--line)', display: 'grid', gap: 5, fontSize: 10.5 }}
            >
              {isServer && (snap ? (
                snap.services.map((s) => (
                  <div key={s.name} style={{ display: 'grid', gridTemplateColumns: '1fr auto 58px', gap: 8, color: 'var(--ink2)', opacity: valueOpacity }}>
                    <span style={{ color: s.state === 'up' ? 'var(--green)' : s.state === 'down' ? 'var(--red)' : 'var(--ink3)' }}>
                      {s.state === 'up' ? '●' : s.state === 'down' ? '✕' : '?'} {s.name}
                    </span>
                    <span>{s.memoryMb === null ? s.state : `${s.memoryMb} MB`}</span>
                    <span style={{ textAlign: 'right', color: 'var(--ink3)' }}>
                      {s.uptimeSeconds === null ? '' : formatDuration(s.uptimeSeconds)}
                    </span>
                  </div>
                ))
              ) : (
                <span style={{ color: 'var(--ink3)' }}>{offline ? 'Offline. This browser has never seen it.' : 'Asking…'}</span>
              ))}
              {facts.map((f) => (
                <span key={String(f)} style={{ color: 'var(--ink2)' }}>{f}</span>
              ))}
              {isServer && snap && offline && <span style={{ color: 'var(--accent)' }}>{ageLabel(telemetry)}</span>}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
            {selectedNode.specs.map((s) => (
              <div
                key={s.label}
                style={{
                  padding: '8px 9px',
                  borderRadius: 4,
                  background: 'var(--bg2)',
                  border: '1px solid var(--line)',
                }}
              >
                <div className="mono" style={{ fontSize: 9, letterSpacing: '0.06em', color: 'var(--ink3)' }}>
                  {s.label.toUpperCase()}
                </div>
                <div className="mono" style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink)', marginTop: 3 }}>
                  {s.value}
                </div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: 1 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink3)', overflowWrap: 'anywhere' }}>
                {selectedNode.source.file}
              </span>
              <span className="mono" style={{ fontSize: 9.5, color: 'var(--cyan)', flexShrink: 0 }}>
                FROM THE REPO
              </span>
            </div>
            <pre
              className="mono"
              style={{
                margin: 0,
                padding: '10px 11px',
                borderRadius: 4,
                background: 'var(--bg2)',
                border: '1px solid var(--line)',
                fontSize: 10.5,
                lineHeight: 1.5,
                color: 'var(--ink2)',
                overflow: 'auto',
                maxHeight: 220,
                flex: 1,
              }}
            >
              <code>{snippets[selectedNode.id]}</code>
            </pre>
          </div>
        </aside>
      </div>

      {/* Every value here is reported by the API; anything missing says so. */}
      <div
        style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: 10 }}
      >
        <Kpi title="HOST CPU" color="var(--accent)" opacity={valueOpacity} value={snap?.cpuPercent != null ? `${snap.cpuPercent.toFixed(1)}%` : '—'}>
          {snap?.history ? <Sparkline values={snap.history.cpu} color="#ff5420" /> : <Unavailable>{snap ? 'Trend unavailable' : offline ? 'No server to measure' : 'Asking the server'}</Unavailable>}
          <Foot>{snap ? `load ${snap.loadAvg1m ?? '—'} · ${snap.cpus} vCPU ${snap.arch}` : label}</Foot>
        </Kpi>

        <Kpi title="MEMORY" color="var(--cyan)" opacity={valueOpacity} value={snap?.memoryUsedMb != null ? `${snap.memoryUsedMb}M` : '—'}>
          {snap?.history ? <Sparkline values={snap.history.memoryPct} color="#d8a35d" /> : <Unavailable>{snap ? 'Trend unavailable' : offline ? 'No server to measure' : 'Asking the server'}</Unavailable>}
          <Foot>
            {snap?.memoryTotalMb && memPct !== null
              ? `${memPct}% of ${(snap.memoryTotalMb / 1024).toFixed(1)} GB${snap.hostUptimeSeconds !== null ? ` · up ${formatDuration(snap.hostUptimeSeconds)}` : ''}`
              : label}
          </Foot>
        </Kpi>

        <Kpi title="BACKENDS" color="var(--ink)" value={`${(['edge-worker', 'node-oci', 'node-gcp'] as const).filter((id) => health[id] === 'up').length} / 3`}>
          <div className="mono" style={{ minHeight: 26, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 10.5 }}>
            {([['WORKER', telemetry.edge], ['SERVER', telemetry], ['CLOUD RUN', telemetry.gcp]] as const).map(([name, b]) => (
              <span key={name} style={{ padding: '2px 7px', borderRadius: 3, border: `1px solid ${b.phase === 'live' ? 'var(--green)' : 'var(--line2)'}`, color: b.phase === 'live' ? 'var(--green)' : 'var(--ink3)' }}>
                {name} {b.latencyMs !== null ? `${Math.round(b.latencyMs)} ms` : b.phase === 'offline' ? '✕' : b.phase === 'standby' ? 'standby' : '…'}
              </span>
            ))}
          </div>
          <Foot>{snap && !offline ? `Your last round trips · ${snap.requestsLastMinute} req/min on the server` : 'Your last round trips'}</Foot>
        </Kpi>

        <Kpi title="MONTHLY BILL" color="var(--green)" value={bill ? format(bill) : '—'}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {PROVIDERS.map((p) => {
              const spend = spendOf(costs?.[p.id]);
              return (
                <div key={p.id} className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--ink2)' }}>
                  <span>{p.name}</span>
                  <span style={{ color: 'var(--ink3)' }}>{spend ? format(spend) : '—'}</span>
                </div>
              );
            })}
          </div>
          <Foot>{bill ? 'The rest is the domain name' : 'Waiting for the providers'}</Foot>
        </Kpi>
      </div>

      <style>{`
        @media (max-width: 1080px) {
          .topo-grid { grid-template-columns: minmax(0, 1fr) !important; }
        }
      `}</style>
    </section>
  );
}

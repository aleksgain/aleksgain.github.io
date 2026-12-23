// Topology, Terraform graph and free-tier ledger shown on the site.
// Live numbers never belong here: they come from src/lib/telemetry.ts.

export type TopologyNodeId =
  | 'visitor'
  | 'cloudflare-edge'
  | 'pages'
  | 'cf-tunnel'
  | 'oci-vcn'
  | 'node-a'
  | 'node-b';

export interface TopologyNodeSpec {
  id: TopologyNodeId;
  label: string;
  shortLabel: string;
  layer: 'edge' | 'static' | 'tunnel' | 'network' | 'runtime';
  subtitle: string;
  description: string;
  /** What visitors notice if this disappears. */
  ifLost: string;
  position: [number, number, number];
  size: [number, number, number];
  accent: string;
  /** Snippet source, resolved at build time by src/lib/infra-source.ts. */
  source: { file: string; start: string };
  specs: { label: string; value: string }[];
}

export interface TopologyEdgeSpec {
  id: string;
  from: TopologyNodeId;
  to: TopologyNodeId;
  color: string;
}

const NODE_SPECS = [
  { label: 'Shape', value: '1 OCPU / 6 GB' },
  { label: 'Arch', value: 'ARM64 (A1)' },
  { label: 'Containers', value: '4' },
];

export const TOPOLOGY_NODES: TopologyNodeSpec[] = [
  {
    id: 'visitor',
    label: 'Your browser',
    shortLabel: 'YOU',
    layer: 'edge',
    subtitle: 'Runs the whole interface',
    description:
      'Topology, search and command palette all run here. It polls the live API, retries once, then backs off and keeps the last real snapshot.',
    ifLost: 'Then you have bigger problems than this page.',
    position: [-5.7, 0.45, 0.2],
    size: [1.3, 0.7, 1.3],
    accent: '#d6d2c9',
    source: { file: 'src/lib/telemetry.ts', start: 'async function pull()' },
    specs: [
      { label: 'Poll', value: '10 s' },
      { label: 'Backoff', value: 'up to ~60 s' },
      { label: 'Fallback', value: 'Last snapshot' },
    ],
  },
  {
    id: 'cloudflare-edge',
    label: 'Cloudflare edge',
    shortLabel: 'EDGE',
    layer: 'edge',
    subtitle: 'DNS · TLS · DDoS protection',
    description:
      'The front door for both paths. alexkri.net goes to Pages; api.alexkri.net goes down the tunnel. The two paths share nothing after this point.',
    ifLost: 'Everything goes down. This is the one dependency the design accepts.',
    position: [-3.3, 0.65, 0.2],
    size: [1.5, 1.1, 1.5],
    accent: '#ff5420',
    source: { file: 'infra/terraform/modules/cloudflare/main.tf', start: 'resource "cloudflare_dns_record" "api"' },
    specs: [
      { label: 'Site', value: 'alexkri.net' },
      { label: 'API', value: 'api.alexkri.net' },
      { label: 'Plan', value: 'Free' },
    ],
  },
  {
    id: 'pages',
    label: 'Cloudflare Pages',
    shortLabel: 'PAGES',
    layer: 'static',
    subtitle: 'The site itself, prerendered',
    description:
      "Every page is static HTML served from Cloudflare's network. Nothing here waits for a server, so an outage in Frankfurt cannot take the site down.",
    ifLost: 'The site goes down; the API keeps answering, with nobody left to ask it.',
    position: [-0.7, 0.72, -2.1],
    size: [1.7, 1.0, 1.4],
    accent: '#ff5420',
    source: { file: 'astro.config.mjs', start: 'export default defineConfig' },
    specs: [
      { label: 'Rendering', value: 'Static' },
      { label: 'Servers', value: 'None' },
      { label: 'Deploy', value: 'Every push' },
    ],
  },
  {
    id: 'cf-tunnel',
    label: 'Cloudflare Tunnel',
    shortLabel: 'TUNNEL',
    layer: 'tunnel',
    subtitle: 'One tunnel, two connectors',
    description:
      'Each node dials out to Cloudflare and joins the same tunnel. If one connector drops, requests go to the other. Nobody ever connects in.',
    ifLost: 'Live telemetry goes offline. The site stays up and shows the last snapshot.',
    position: [-0.6, 0.55, 1.4],
    size: [1.4, 0.9, 1.4],
    accent: '#d8a35d',
    source: {
      file: 'infra/terraform/modules/cloudflare/main.tf',
      start: 'resource "cloudflare_zero_trust_tunnel_cloudflared_config" "api"',
    },
    specs: [
      { label: 'Direction', value: 'Outbound only' },
      { label: 'Replicas', value: '2' },
      { label: 'Routes', value: 'API only' },
    ],
  },
  {
    id: 'oci-vcn',
    label: 'OCI network',
    shortLabel: 'OCI FRANKFURT',
    layer: 'network',
    subtitle: 'eu-frankfurt-1 · Always Free',
    description:
      'A small VCN whose security group has no ingress rules at all: no HTTP, no HTTPS, no SSH. CI cannot log in either; nodes pull their own releases.',
    ifLost: 'Both nodes go with it. Live telemetry stops; the site does not.',
    position: [3.0, 0.3, 1.4],
    size: [3.4, 0.42, 5.0],
    accent: '#948f84',
    source: {
      file: 'infra/terraform/modules/network/main.tf',
      start: 'resource "oci_core_network_security_group_security_rule" "egress_all"',
    },
    specs: [
      { label: 'Ingress rules', value: '0' },
      { label: 'Allowance', value: '2 OCPU / 12 GB' },
      { label: 'Secrets', value: 'OCI Vault' },
    ],
  },
  {
    id: 'node-a',
    label: 'Node A',
    shortLabel: 'NODE A',
    layer: 'runtime',
    subtitle: 'Availability domain 1 · takes releases first',
    description:
      'Go telemetry API, VictoriaMetrics, node-exporter and cloudflared. Updates here first each hour. A release that fails its health check is rolled back while node B serves.',
    ifLost: 'Node B answers instead. History restarts from what node B has recorded.',
    position: [3.0, 1.0, 0.1],
    size: [2.2, 0.95, 1.5],
    accent: '#3dbe7a',
    source: { file: 'infra/node/compose.yaml', start: 'telemetry-api:' },
    specs: NODE_SPECS,
  },
  {
    id: 'node-b',
    label: 'Node B',
    shortLabel: 'NODE B',
    layer: 'runtime',
    subtitle: 'Availability domain 2 · updates 30 minutes later',
    description:
      'The same stack in a different availability domain. It shares no disk, database or deploy moment with node A, so the two have few ways to fail together.',
    ifLost: 'Node A answers instead.',
    position: [3.0, 1.0, 2.7],
    size: [2.2, 0.95, 1.5],
    accent: '#3dbe7a',
    source: { file: 'infra/terraform/environments/prod/variables.tf', start: 'variable "nodes"' },
    specs: NODE_SPECS,
  },
];

export const TOPOLOGY_EDGES: TopologyEdgeSpec[] = [
  { id: 'e-vis-cf', from: 'visitor', to: 'cloudflare-edge', color: '#d6d2c9' },
  { id: 'e-cf-pages', from: 'cloudflare-edge', to: 'pages', color: '#ff5420' },
  { id: 'e-cf-tun', from: 'cloudflare-edge', to: 'cf-tunnel', color: '#d8a35d' },
  { id: 'e-tun-a', from: 'cf-tunnel', to: 'node-a', color: '#3dbe7a' },
  { id: 'e-tun-b', from: 'cf-tunnel', to: 'node-b', color: '#3dbe7a' },
];

export interface FinOpsLineItem {
  resource: string;
  spec: string;
  allowance: string;
  usedPct: number | null;
}

export const FINOPS_LEDGER: FinOpsLineItem[] = [
  { resource: 'OCI Ampere A1 compute', spec: '2 nodes × 1 OCPU / 6 GB', allowance: '2 OCPU / 12 GB', usedPct: 100 },
  { resource: 'OCI boot volumes', spec: '2 × 50 GB', allowance: '200 GB', usedPct: 50 },
  { resource: 'OCI Object Storage', spec: 'Terraform state, drill reports', allowance: '20 GB', usedPct: 1 },
  { resource: 'OCI Vault', spec: '1 secret, software key', allowance: '150 secrets', usedPct: 1 },
  { resource: 'Cloudflare Pages, DNS and Tunnel', spec: 'Site, API hostname, 1 tunnel', allowance: 'Free plan', usedPct: null },
];

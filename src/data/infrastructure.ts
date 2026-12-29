// Topology and Terraform graph shown on the site.
// Live numbers never belong here: they come from src/lib/telemetry.ts.

export type TopologyNodeId =
  | 'visitor'
  | 'cloudflare-edge'
  | 'pages'
  | 'edge-worker'
  | 'cf-tunnel'
  | 'oci-vcn'
  | 'node-oci'
  | 'node-gcp'
  | 'github';

export interface TopologyNodeSpec {
  id: TopologyNodeId;
  label: string;
  shortLabel: string;
  layer: 'edge' | 'static' | 'tunnel' | 'network' | 'runtime' | 'source';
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
  /** How a release travels. Dashed, and nothing moves on it: no visitor goes this way. */
  release?: true;
}

export const TOPOLOGY_NODES: TopologyNodeSpec[] = [
  {
    id: 'visitor',
    label: 'Your browser',
    shortLabel: 'YOU',
    layer: 'edge',
    subtitle: 'Runs the whole interface',
    description:
      'Topology, search and command palette all run here. It polls the backends separately, so the map shows what you can reach, not what one server claims about another.',
    ifLost: 'Then you have bigger problems than this page.',
    position: [-5.7, 0.45, 0.2],
    size: [1.3, 0.7, 1.3],
    accent: '#d6d2c9',
    source: { file: 'src/lib/telemetry.ts', start: 'function poller(' },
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
      'The front door for every path. alexkri.net goes to Pages, edge.alexkri.net to a Worker, api.alexkri.net down the tunnel. They share nothing after this point.',
    ifLost: 'The site goes down with it. Cloud Run would still answer, but no page would be left to ask.',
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
    ifLost: 'The site goes down; the backends keep answering, with nobody left to ask them.',
    position: [-0.7, 0.72, -2.3],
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
    id: 'edge-worker',
    label: 'Cloudflare Worker',
    shortLabel: 'WORKER',
    layer: 'edge',
    subtitle: 'The backend without a server',
    description:
      'Answers by itself from the location nearest to you. It checks the server every minute, watches the nightly drill from outside and keeps the results, so they outlive any machine. Some nights it is the one that gets switched off.',
    ifLost: 'The server answers instead, with its own numbers. Drill history is unavailable until the Worker is back.',
    position: [-0.7, 0.72, -0.3],
    size: [1.7, 1.0, 1.4],
    accent: '#3d8fd1',
    source: { file: 'services/edge/src/witness.ts', start: 'private async checkNode(' },
    specs: [
      { label: 'Servers', value: 'None' },
      { label: 'Storage', value: 'SQLite' },
      { label: 'Allowance', value: '100k req/day' },
    ],
  },
  {
    id: 'cf-tunnel',
    label: 'Cloudflare Tunnel',
    shortLabel: 'TUNNEL',
    layer: 'tunnel',
    subtitle: 'The only way to the server',
    description:
      'The server dials out to Cloudflare and requests come back down that connection. Nobody ever connects in.',
    ifLost: 'The server is cut off. The Worker keeps answering, and drill history is safe with it.',
    position: [-0.6, 0.55, 1.7],
    size: [1.4, 0.9, 1.4],
    accent: '#d8a35d',
    source: {
      file: 'infra/terraform/modules/cloudflare/main.tf',
      start: 'resource "cloudflare_zero_trust_tunnel_cloudflared_config" "api"',
    },
    specs: [
      { label: 'Direction', value: 'Outbound only' },
      { label: 'Open ports', value: '0' },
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
      'A small VCN whose security group has no ingress rules at all: no HTTP, no HTTPS, no SSH. CI cannot log in either; the server pulls its own releases.',
    ifLost: 'The server goes with it. The Worker and the site do not notice.',
    position: [3.0, 0.3, 1.7],
    size: [3.2, 0.42, 2.8],
    accent: '#948f84',
    source: {
      file: 'infra/terraform/modules/network/main.tf',
      start: 'resource "oci_core_network_security_group_security_rule" "egress_all"',
    },
    specs: [
      { label: 'Ingress rules', value: '0' },
      { label: 'Region', value: 'Frankfurt' },
      { label: 'Secrets', value: 'OCI Vault' },
    ],
  },
  {
    id: 'node-oci',
    label: 'The server',
    shortLabel: 'SERVER',
    layer: 'runtime',
    subtitle: 'One small VM · broken on purpose at 02:20 UTC',
    description:
      'Go API, VictoriaMetrics, node-exporter and cloudflared. It updates itself every hour and rolls back a release that fails its health check. Most nights it breaks itself for real, and now and then it is deleted and built again, but only while the Worker is there to cover.',
    ifLost: 'The Worker keeps answering. Terraform builds a new one, and its history is still there.',
    position: [3.0, 1.0, 1.7],
    size: [2.2, 0.95, 1.6],
    accent: '#3dbe7a',
    source: { file: 'infra/node/drill.sh', start: 'case "$kind" in' },
    specs: [
      { label: 'Shape', value: '1/8 OCPU / 1 GB' },
      { label: 'Arch', value: 'x86-64 (AMD)' },
      { label: 'Containers', value: '4' },
    ],
  },
  {
    id: 'node-gcp',
    label: 'Google Cloud Run',
    shortLabel: 'CLOUD RUN',
    layer: 'runtime',
    subtitle: 'The understudy · us-east1',
    description:
      'The same container image as the server, asleep until somebody calls. Your browser only turns to it when the other two are gone, and reaches it without Cloudflare in between.',
    ifLost: 'Nobody notices, unless the Worker and the server are gone too.',
    position: [3.0, 0.72, -2.3],
    size: [1.8, 0.8, 1.4],
    accent: '#9a86e0',
    source: { file: '.github/workflows/release-api.yml', start: 'gcloud run deploy' },
    specs: [
      { label: 'Size', value: '0.08 vCPU / 128 MB' },
      { label: 'Stored keys', value: '0' },
      { label: 'Role', value: 'Standby' },
    ],
  },
  {
    id: 'github',
    label: 'GitHub',
    shortLabel: 'GITHUB',
    layer: 'source',
    subtitle: 'Where every change starts',
    description:
      'The posts are Markdown files in this repository, so the blog has no database. Merging builds the site and releases the backends: CI deploys the Worker, Google lets CI in without a stored key, and the server collects its own release.',
    ifLost: 'No visitor notices. The site, the backends and the drills carry on; I cannot publish until it is back.',
    position: [-0.7, 0.5, 4.3],
    size: [1.7, 0.7, 1.3],
    accent: '#948f84',
    source: { file: 'src/content.config.ts', start: 'const blog = defineCollection(' },
    specs: [
      { label: 'Posts', value: 'Markdown files' },
      { label: 'CI cost', value: '$0, as it is public' },
      { label: 'Visitors', value: 'None pass here' },
    ],
  },
];

export const TOPOLOGY_EDGES: TopologyEdgeSpec[] = [
  { id: 'e-vis-cf', from: 'visitor', to: 'cloudflare-edge', color: '#d6d2c9' },
  { id: 'e-cf-pages', from: 'cloudflare-edge', to: 'pages', color: '#ff5420' },
  { id: 'e-cf-tun', from: 'cloudflare-edge', to: 'cf-tunnel', color: '#d8a35d' },
  { id: 'e-cf-worker', from: 'cloudflare-edge', to: 'edge-worker', color: '#3d8fd1' },
  { id: 'e-vis-gcp', from: 'visitor', to: 'node-gcp', color: '#9a86e0' },
  { id: 'e-tun-node', from: 'cf-tunnel', to: 'node-oci', color: '#3dbe7a' },
  { id: 'r-pages', from: 'github', to: 'pages', color: '#948f84', release: true },
  { id: 'r-worker', from: 'github', to: 'edge-worker', color: '#948f84', release: true },
  { id: 'r-gcp', from: 'github', to: 'node-gcp', color: '#948f84', release: true },
  // The other way round: nobody can push to the server.
  { id: 'r-node', from: 'node-oci', to: 'github', color: '#948f84', release: true },
];

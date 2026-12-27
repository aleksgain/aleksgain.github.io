// src/data/architecture.ts
// Structured architecture case studies & career milestones derived from src/resume.md,
// wired for contextual cross-highlighting across skills, clouds, and certifications.

export interface CaseStudy {
  id: string;
  title: string;
  company: string;
  period: string;
  impactMetric: string;
  impactLabel: string;
  summary: string;
  architectureDetails: string[];
  clouds: ('AWS' | 'Azure' | 'GCP' | 'OCI' | 'On-Prem')[];
  skills: string[];
  certMatches: string[];
  accent: string;
}

export const CASE_STUDIES: CaseStudy[] = [
  {
    id: 'hx-ms-fram-k8s',
    title: 'Shipboard Kubernetes Fleet Rollout (MS Fram)',
    company: 'HX Expeditions',
    period: '2025 – Present',
    impactMetric: 'Fleet-wide',
    impactLabel: 'Edge & shipboard K8s',
    summary:
      'Led the fleet-wide rollout of the Otalio ship-management platform, standing up Kubernetes clusters, running sizing and performance audits, and spending a month aboard MS Fram on hands-on shipboard implementation.',
    architectureDetails: [
      'Designed resilient shipboard Kubernetes sizing profiles built for intermittent maritime connectivity.',
      'Ran vendor performance & resource audits, enforcing HX Architecture Review Board IaC and monitoring baselines.',
      'Delivered hands-on cutover and operational handoff directly aboard expedition vessel MS Fram.',
    ],
    clouds: ['Azure', 'On-Prem'],
    skills: ['Kubernetes', 'Terraform', 'Observability', 'Architecture Review'],
    certMatches: ['CKA'],
    accent: '#ff5420',
  },
  {
    id: 'hx-k8s-finops',
    title: 'Cluster Rescue & Multi-Cloud FinOps',
    company: 'HX Expeditions',
    period: '2025 – Present',
    impactMetric: '180% → 80%',
    impactLabel: 'Requests reclaimed · ~30% bill cut',
    summary:
      'Audited an over-committed Kubernetes estate causing recurring production crashes, bringing CPU/memory requests from 180% down to 80% without scaling up—while slashing Azure and AWS spend by ~30%.',
    architectureDetails: [
      'Eliminated noisy-neighbor evictions and OOM cascades by rightsizing requests/limits to real telemetry profiles.',
      'Avoided an expensive cluster scale-up while simultaneously stabilizing production workloads.',
      'Executed Azure + AWS FinOps program (rightsizing, reservations, savings plans) and unblocked an Exchange migration saving ~$60k.',
    ],
    clouds: ['Azure', 'AWS'],
    skills: ['Kubernetes', 'FinOps', 'Observability', 'Terraform'],
    certMatches: ['CKA', 'AWS SA Pro'],
    accent: '#3dbe7a',
  },
  {
    id: 'hx-zero-trust',
    title: 'Zero-Trust Identity & ANZ Contact Centre',
    company: 'HX Expeditions',
    period: '2025 – Present',
    impactMetric: '4s → <20ms',
    impactLabel: 'ANZ latency · Unified Entra ID SSO',
    summary:
      'Unified identity across AWS, GitHub, Grafana, Cloudflare, and NinjaOne via Entra ID federation, and delivered a second Amazon Connect tenant with Salesforce cutting ANZ contact-centre latency by 99.5%.',
    architectureDetails: [
      'Replaced scattered static credentials with Entra ID SAML/OIDC federation and vendor-agnostic privileged access via NinjaOne + bastions.',
      'Engineered regional Amazon Connect tenancy integrated with Salesforce to drop ANZ latency from 4 seconds to under 20 ms.',
      'Simplified legacy multi-file partner integrations into a single-document live API spec, cutting onboarding from 3–4 months to weeks.',
    ],
    clouds: ['AWS', 'Azure'],
    skills: ['Zero Trust', 'Identity / Entra ID', 'Serverless', 'CI/CD'],
    certMatches: ['AWS SA Pro', 'Wiz'],
    accent: '#d8a35d',
  },
  {
    id: 'revolgy-observability',
    title: 'One-Click Multi-Tenant Observability Platform',
    company: 'Revolgy',
    period: '2019 – 2025',
    impactMetric: '5 min TTD',
    impactLabel: '20 client estates · <3h TTR',
    summary:
      'Built a standardized Prometheus + Grafana observability platform deployed via Argo CD across up to 20 fintech, healthcare, and cloud-native client estates, cutting time-to-detect to 5 minutes.',
    architectureDetails: [
      'GitOps-driven deployment via Argo CD & Helm made onboarding new client estates a repeatable one-click workflow.',
      'Owned platform reliability, Kubernetes upgrade cycles (avoiding EOL surcharges), and ~20% average cloud cost reductions.',
      'Included real-time industrial IoT sensor logging and analytics infrastructure.',
    ],
    clouds: ['AWS', 'GCP'],
    skills: ['Kubernetes', 'Observability', 'Argo CD', 'Terraform', 'FinOps'],
    certMatches: ['CKA', 'GCP PCA', 'AWS SA Pro'],
    accent: '#ff5420',
  },
  {
    id: 'revolgy-gpu-eks',
    title: 'Self-Hosted GPU ML Inference on EKS',
    company: 'Revolgy',
    period: '2019 – 2025',
    impactMetric: 'GPU Slicing',
    impactLabel: 'Autoscaled clinical ML on EKS',
    summary:
      'Architected self-hosted NVIDIA GPU inference infrastructure on Amazon EKS for a mental-health platform performing post-session clinical analysis, complete with workload-driven autoscaling and GPU slicing.',
    architectureDetails: [
      'Implemented GPU time-slicing and autoscaling node groups to maximize expensive accelerator utilization.',
      'Isolated clinical data paths with strict VPC segmentation and zero-egress inference security controls.',
      'Balanced burst latency against FinOps targets using spot/on-demand node capacity mixes.',
    ],
    clouds: ['AWS'],
    skills: ['Kubernetes', 'GPU / ML Ops', 'Terraform', 'Zero Trust'],
    certMatches: ['CKA', 'AWS SA Pro'],
    accent: '#d8a35d',
  },
  {
    id: 'alexkri-oci-control-plane',
    title: 'Three Clouds, One Broken Nightly (This Site)',
    company: 'alexkri.net',
    period: '2026',
    impactMetric: '3 clouds · $1 a month',
    impactLabel: '0 ingress rules · self-updating',
    summary:
      'This site: static pages on Cloudflare Pages, plus a live API that runs as a Cloudflare Worker and as a small server on Oracle Cloud, with Google Cloud Run on standby. Any two of them can disappear and the third keeps answering.',
    architectureDetails: [
      'Three backends on three providers; the browser asks two and turns to the third, which it reaches without Cloudflare, when both are gone.',
      'GitHub deploys to Google Cloud without a stored key, and may touch only that one service.',
      'The server joins an outbound-only Cloudflare Tunnel; there are no ingress rules, no SSH, and no CI access to it.',
      'It pulls its own releases every hour, health-checks them, and rolls back on failure.',
      'Every night the server breaks itself for real while the Worker watches from outside. Results are published on the home page, failures included.',
    ],
    clouds: ['OCI', 'GCP'],
    skills: ['Terraform', 'Docker', 'Zero Trust', 'Observability', 'FinOps', 'CI/CD'],
    certMatches: ['CKA', 'GCP PCA', 'AWS SA Pro'],
    accent: '#3dbe7a',
  },
];

export const HIGHLIGHT_SKILLS = [
  'Kubernetes',
  'Terraform',
  'FinOps',
  'Observability',
  'Zero Trust',
  'GPU / ML Ops',
  'Argo CD',
  'Docker',
  'CI/CD',
  'Identity / Entra ID',
] as const;

export const CLOUD_PLATFORMS = ['AWS', 'Azure', 'GCP', 'OCI', 'On-Prem'] as const;

/// <reference path="../.astro/types.d.ts" />
interface ImportMetaEnv {
  /** Telemetry API origin. Defaults to https://api.alexkri.net. */
  readonly PUBLIC_API_BASE?: string;
  /** Worker origin. Defaults to https://edge.alexkri.net. */
  readonly PUBLIC_EDGE_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  __toggleTheme?: () => void;
  __toggleSidebar?: () => void;
}

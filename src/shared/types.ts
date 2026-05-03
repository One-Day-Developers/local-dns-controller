// ─── Shared Types ────────────────────────────────────────────────────────────
// Used by both main and renderer processes.

export interface DomainEntry {
  id: string;
  domain: string;        // fully qualified: blog.example.com
  ip: string;            // always 127.0.0.1 for local
  port: number;
  enabled: boolean;
  https: boolean;
  createdAt: string;     // ISO date string
}

export type DnsMode = "hosts" | "dns" | "wildcard";

export interface AppConfig {
  mode: DnsMode;
  dnsPort: number;
  proxyPort: number;
  wildcardTld: string;   // e.g. "test"
  autoStart: boolean;
  httpsEnabled: boolean;
}

export interface PortScanResult {
  port: number;
  inUse: boolean;
  pid?: number;
}

export interface BackupEntry {
  filename: string;
  path: string;
  createdAt: string;
  sizeBytes: number;
}

export interface IpcResponse<T = void> {
  success: boolean;
  data?: T;
  error?: string;
}

// IPC channel names — single source of truth
export const IPC = {
  ADD_DOMAIN:        "addDomain",
  REMOVE_DOMAIN:     "removeDomain",
  TOGGLE_DOMAIN:     "toggleDomain",
  GET_DOMAINS:       "getDomains",
  UPDATE_CONFIG:     "updateConfig",
  GET_CONFIG:        "getConfig",
  SCAN_PORTS:        "scanPorts",
  START_DNS:         "startDns",
  STOP_DNS:          "stopDns",
  START_PROXY:       "startProxy",
  STOP_PROXY:        "stopProxy",
  DNS_STATUS:        "dnsStatus",
  PROXY_STATUS:      "proxyStatus",
  LIST_BACKUPS:      "listBackups",
  RESTORE_BACKUP:    "restoreBackup",
  OPEN_DOMAIN:       "openDomain",
  GET_HOSTS_PREVIEW: "getHostsPreview",
  EDIT_DOMAIN:       "editDomain",
} as const;

export type IpcChannel = typeof IPC[keyof typeof IPC];

// ─── DevDns Renderer API ─────────────────────────────────────────────────────
// Mirrors the object exposed by the preload contextBridge.
// Defined here so both preload.ts and renderer/app.ts can reference it
// without one importing the other (which would pull Electron into the bundle).

export interface DevDnsAPI {
  // Domains
  getDomains():   Promise<IpcResponse<DomainEntry[]>>;
  addDomain(payload: { subdomain: string; domain: string; port: number; https?: boolean }): Promise<IpcResponse<DomainEntry>>;
  removeDomain(domain: string):  Promise<IpcResponse>;
  toggleDomain(domain: string):  Promise<IpcResponse<DomainEntry>>;
  editDomain(domain: string, patch: { port?: number; https?: boolean }): Promise<IpcResponse<DomainEntry>>;
  // Config
  getConfig():              Promise<IpcResponse<AppConfig>>;
  updateConfig(patch: Partial<AppConfig>): Promise<IpcResponse<AppConfig>>;
  // DNS
  startDns():     Promise<IpcResponse<{ running: boolean; port: number }>>;
  stopDns():      Promise<IpcResponse<{ running: boolean }>>;
  getDnsStatus(): Promise<IpcResponse<{ running: boolean }>>;
  // Proxy
  startProxy():     Promise<IpcResponse<{ running: boolean }>>;
  stopProxy():      Promise<IpcResponse<{ running: boolean }>>;
  getProxyStatus(): Promise<IpcResponse<{ running: boolean }>>;
  // Ports
  scanPorts(): Promise<IpcResponse<PortScanResult[]>>;
  // Backups
  listBackups():             Promise<IpcResponse<BackupEntry[]>>;
  restoreBackup(file: string): Promise<IpcResponse>;
  // Utility
  openDomain(domain: string): Promise<IpcResponse>;
  getHostsPreview():          Promise<IpcResponse<string>>;
  // Events from main → renderer
  onDnsResolved(cb: (qname: string) => void): void;
  onProxyRequest(cb: (info: { host: string; target: string; method: string }) => void): void;
  onEngineError(cb: (info: { engine: string; message: string }) => void): void;
  onEngineStatusChange(cb: (info: { engine: string; running: boolean }) => void): void;
}

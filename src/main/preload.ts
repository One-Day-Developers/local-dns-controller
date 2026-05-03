import { contextBridge, ipcRenderer } from "electron";
import type { DevDnsAPI } from "../shared/types";
import { IPC } from "../shared/types";

// ─── Preload / Context Bridge ─────────────────────────────────────────────────
// Exposes a typed API to the renderer process without enabling nodeIntegration.
// All IPC calls are explicitly whitelisted here.

const api = {
  // ─── Domains ────────────────────────────────────────────────────────────
  getDomains:     () => ipcRenderer.invoke(IPC.GET_DOMAINS),
  addDomain:      (payload: { subdomain: string; domain: string; port: number; https?: boolean }) =>
    ipcRenderer.invoke(IPC.ADD_DOMAIN, payload),
  removeDomain:   (domain: string)  => ipcRenderer.invoke(IPC.REMOVE_DOMAIN, domain),
  toggleDomain:   (domain: string)  => ipcRenderer.invoke(IPC.TOGGLE_DOMAIN, domain),  editDomain:     (domain: string, patch: { port?: number; https?: boolean }) =>
    ipcRenderer.invoke(IPC.EDIT_DOMAIN, domain, patch),
  // ─── Config ─────────────────────────────────────────────────────────────
  getConfig:      () => ipcRenderer.invoke(IPC.GET_CONFIG),
  updateConfig:   (patch: object)   => ipcRenderer.invoke(IPC.UPDATE_CONFIG, patch),

  // ─── DNS ────────────────────────────────────────────────────────────────
  startDns:       () => ipcRenderer.invoke(IPC.START_DNS),
  stopDns:        () => ipcRenderer.invoke(IPC.STOP_DNS),
  getDnsStatus:   () => ipcRenderer.invoke(IPC.DNS_STATUS),

  // ─── Proxy ──────────────────────────────────────────────────────────────
  startProxy:     () => ipcRenderer.invoke(IPC.START_PROXY),
  stopProxy:      () => ipcRenderer.invoke(IPC.STOP_PROXY),
  getProxyStatus: () => ipcRenderer.invoke(IPC.PROXY_STATUS),

  // ─── Ports ──────────────────────────────────────────────────────────────
  scanPorts:      () => ipcRenderer.invoke(IPC.SCAN_PORTS),

  // ─── Backups ────────────────────────────────────────────────────────────
  listBackups:    () => ipcRenderer.invoke(IPC.LIST_BACKUPS),
  restoreBackup:  (filename: string) => ipcRenderer.invoke(IPC.RESTORE_BACKUP, filename),

  // ─── Utility ────────────────────────────────────────────────────────────
  openDomain:        (domain: string) => ipcRenderer.invoke(IPC.OPEN_DOMAIN, domain),
  getHostsPreview:   () => ipcRenderer.invoke(IPC.GET_HOSTS_PREVIEW),

  // ─── Events from main → renderer ────────────────────────────────────────
  onDnsResolved:  (cb: (qname: string) => void) => {
    ipcRenderer.on("dnsResolved", (_e, qname) => cb(qname));
  },
  onProxyRequest: (cb: (info: { host: string; target: string; method: string }) => void) => {
    ipcRenderer.on("proxyRequest", (_e, info) => cb(info));
  },
  onEngineError:  (cb: (info: { engine: string; message: string }) => void) => {
    ipcRenderer.on("engineError", (_e, info) => cb(info));
  },  onEngineStatusChange: (cb: (info: { engine: string; running: boolean }) => void) => {
    ipcRenderer.on("engineStatusChange", (_e, info) => cb(info));
  },};

contextBridge.exposeInMainWorld("devdns", api as DevDnsAPI);

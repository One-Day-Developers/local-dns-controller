// ─── DevDNS OD2 — Renderer Process ────────────────────────────────────────────
// All window.devdns calls are injected by the preload script (contextBridge).

import type { DevDnsAPI, DomainEntry, AppConfig, BackupEntry, PortScanResult } from "../shared/types";

declare global {
  interface Window {
    devdns: DevDnsAPI;
    // Google Analytics
    dataLayer: unknown[];
    gtag: (...args: unknown[]) => void;
  }
}

// api is assigned inside init() after verifying the preload injected it.
let api: DevDnsAPI;

// ─── Google Analytics ─────────────────────────────────────────────────────────

function initAnalytics(): void {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function (...args: unknown[]) { window.dataLayer.push(args); };
  window.gtag("js", new Date());
  window.gtag("config", "G-5GCMT1KYDE");
}

// ─── State ────────────────────────────────────────────────────────────────────

let domains:   DomainEntry[] = [];
let config:    AppConfig | null = null;
let dnsRunning   = false;
let proxyRunning = false;

// ─── Utility ─────────────────────────────────────────────────────────────────

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Element #${id} not found`);
  return el;
}

function $q<T extends HTMLElement>(sel: string, parent: HTMLElement | Document = document): T {
  const el = parent.querySelector<T>(sel);
  if (!el) throw new Error(`No element matching "${sel}"`);
  return el;
}

function $$<T extends HTMLElement>(sel: string): NodeListOf<T> {
  return document.querySelectorAll<T>(sel);
}

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1)  return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// ─── Toast ────────────────────────────────────────────────────────────────────

function toast(msg: string, type: "success" | "error" | "info" = "info", ms = 3200): void {
  const container = $("toast-container");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// ─── Log ──────────────────────────────────────────────────────────────────────

function logEntry(msg: string, kind: "info" | "good" | "warn" | "error" = "info"): void {
  const box = $("activity-log");
  const line = document.createElement("span");
  line.className = `log-line ${kind}`;
  const ts = new Date().toLocaleTimeString();
  line.textContent = `[${ts}] ${msg}`;
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;

  // Keep max 200 lines
  while (box.children.length > 200) {
    box.removeChild(box.firstChild!);
  }
}

// ─── Navigation ──────────────────────────────────────────────────────────────

function initNav(): void {
  $$<HTMLElement>(".nav-item[data-panel]").forEach((item) => {
    item.addEventListener("click", () => {
      const target = item.dataset.panel!;
      $$(".nav-item").forEach((n) => n.classList.remove("active"));
      item.classList.add("active");
      $$(".panel").forEach((p) => p.classList.remove("active"));
      $(`panel-${target}`).classList.add("active");

      // Lazy-load panel data
      if (target === "hosts")   loadHostsPreview();
      if (target === "backups") loadBackups();
      if (target === "settings" && config) applyCfgToSettings(config);
    });
  });
}

// ─── Engine Pills ─────────────────────────────────────────────────────────────

function updatePill(id: string, running: boolean): void {
  const pill = $(id);
  pill.classList.toggle("running", running);
  pill.classList.remove("error");
}

async function initPills(): Promise<void> {
  const [dnsRes, proxyRes] = await Promise.all([
    api.getDnsStatus(),
    api.getProxyStatus(),
  ]);
  dnsRunning   = dnsRes.data?.running ?? false;
  proxyRunning = proxyRes.data?.running ?? false;
  updatePill("pill-dns",   dnsRunning);
  updatePill("pill-proxy", proxyRunning);
}

function bindPills(): void {
  $("pill-dns").addEventListener("click", async () => {
    try {
      if (dnsRunning) {
        await api.stopDns();
        dnsRunning = false;
        toast("DNS engine stopped.", "info");
        logEntry("DNS engine stopped.", "warn");
      } else {
        await api.startDns();
        dnsRunning = true;
        toast("DNS engine started.", "success");
        logEntry("DNS engine started on port 5353.", "good");
      }
      updatePill("pill-dns", dnsRunning);
    } catch (e) {
      toast(String(e), "error");
    }
  });

  $("pill-proxy").addEventListener("click", async () => {
    try {
      if (proxyRunning) {
        await api.stopProxy();
        proxyRunning = false;
        toast("Proxy engine stopped.", "info");
        logEntry("Proxy engine stopped.", "warn");
      } else {
        await api.startProxy();
        proxyRunning = true;
        toast("Proxy engine started.", "success");
        logEntry("Proxy engine started.", "good");
      }
      updatePill("pill-proxy", proxyRunning);
    } catch (e) {
      toast(String(e), "error");
    }
  });
}

// ─── Mode Buttons ─────────────────────────────────────────────────────────────

function initModeButtons(): void {
  $$<HTMLButtonElement>(".mode-btn[data-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.mode as "hosts" | "dns" | "wildcard";
      const res = await api.updateConfig({ mode });
      if (!res.success) { toast(res.error ?? "Mode update failed.", "error"); return; }
      $$(".mode-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      toast(`Mode changed to ${mode}.`, "success");
      logEntry(`Mode set to ${mode}.`, "info");
    });
  });
}

// ─── Add Domain Form ─────────────────────────────────────────────────────────

function initAddForm(): void {
  const subdomain = $("input-subdomain") as HTMLInputElement;
  const domain    = $("input-domain")    as HTMLInputElement;
  const port      = $("input-port")      as HTMLInputElement;
  const preview   = $("add-preview");
  const btnAdd    = $("btn-add");

  function updatePreview(): void {
    const sub  = subdomain.value.trim();
    const base = domain.value.trim();
    const p    = port.value.trim();
    if (!base) { preview.style.display = "none"; return; }
    const full = sub ? `${sub}.${base}` : base;
    preview.style.display = "block";
    preview.textContent = `→  ${full}${p ? ` : ${p}` : ""}`;
  }

  subdomain.addEventListener("input", updatePreview);
  domain.addEventListener("input", updatePreview);
  port.addEventListener("input", updatePreview);

  btnAdd.addEventListener("click", async () => {
    const sub  = subdomain.value.trim();
    const base = domain.value.trim();
    const p    = parseInt(port.value.trim(), 10);

    if (!base) { toast("Base domain is required.", "error"); return; }
    if (!p || p < 1 || p > 65535) { toast("Enter a valid port (1–65535).", "error"); return; }

    btnAdd.setAttribute("disabled", "true");
    try {
      const res = await api.addDomain({ subdomain: sub, domain: base, port: p });
      if (!res.success) { toast(res.error ?? "Failed to add domain.", "error"); return; }

      toast(`${res.data!.domain} → ${p} added!`, "success");
      logEntry(`Added ${res.data!.domain} → localhost:${p}`, "good");

      subdomain.value = "";
      domain.value    = "";
      port.value      = "";
      preview.style.display = "none";

      await loadDomains();
    } catch (e) {
      toast(String(e), "error");
    } finally {
      btnAdd.removeAttribute("disabled");
    }
  });

  // Allow Enter key on port field
  port.addEventListener("keydown", (e) => {
    if (e.key === "Enter") btnAdd.click();
  });
}

// ─── Domain List ─────────────────────────────────────────────────────────────

async function loadDomains(): Promise<void> {
  const res = await api.getDomains();
  if (!res.success) { toast(res.error ?? "Failed to load domains.", "error"); return; }
  domains = res.data ?? [];
  renderDomainList();
  updateDomainBadge();
}

function updateDomainBadge(): void {
  $("domain-count").textContent = String(domains.length);
}

function renderDomainList(): void {
  const list = $("domain-list");

  if (domains.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🌐</div>
        <p>No domains configured yet.<br/>Add your first domain above.</p>
      </div>`;
    return;
  }

  list.innerHTML = domains.map((d) => `
    <div class="domain-item${d.enabled ? "" : " disabled"}" data-domain="${escHtml(d.domain)}">
      <button class="domain-toggle${d.enabled ? " on" : ""}" data-action="toggle" data-domain="${escHtml(d.domain)}" title="${d.enabled ? "Click to disable" : "Click to enable"}"></button>
      <span class="domain-name" title="${escHtml(d.domain)}">${escHtml(d.domain)}</span>
      <span class="domain-arrow">→</span>
      <span class="domain-port">:${d.port}</span>
      ${d.https ? '<span class="domain-https">HTTPS</span>' : ""}
      <div class="domain-actions">
        <button class="btn-icon" data-action="open" data-domain="${escHtml(d.domain)}" title="Open in browser">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M2 2h10v10M12 2 5 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
        <button class="btn-icon" data-action="edit" data-domain="${escHtml(d.domain)}" title="Edit domain">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M9.5 2.5l2 2L4 12H2v-2L9.5 2.5Z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
        <button class="btn-icon" data-action="delete" data-domain="${escHtml(d.domain)}" title="Remove domain" style="color:var(--red)">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M2 4h10M5 4V3h4v1M6 7v3M8 7v3M3 4l1 7h6l1-7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
      </div>
    </div>
  `).join("");

  // Bind actions
  list.querySelectorAll<HTMLElement>("[data-action]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const action = el.dataset.action!;
      const domain = el.dataset.domain!;
      if (action === "toggle") handleToggle(domain);
      if (action === "open")   handleOpen(domain);
      if (action === "edit")   openEditModal(domain);
      if (action === "delete") handleDelete(domain);
    });
  });
}

async function handleToggle(domain: string): Promise<void> {
  const res = await api.toggleDomain(domain);
  if (!res.success) { toast(res.error ?? "Toggle failed.", "error"); return; }
  const entry = res.data!;
  logEntry(`${entry.domain} ${entry.enabled ? "enabled" : "disabled"}.`, entry.enabled ? "good" : "warn");
  await loadDomains();
}

async function handleOpen(domain: string): Promise<void> {
  await api.openDomain(domain);
}

async function handleDelete(domain: string): Promise<void> {
  if (!confirm(`Remove "${domain}"?`)) return;
  const res = await api.removeDomain(domain);
  if (!res.success) { toast(res.error ?? "Delete failed.", "error"); return; }
  toast(`${domain} removed.`, "info");
  logEntry(`Removed ${domain}.`, "warn");
  await loadDomains();
}

// ─── Edit Domain Modal ─────────────────────────────────────────────────────

let editHttps = false;

function openEditModal(domain: string): void {
  const entry = domains.find((d) => d.domain === domain);
  if (!entry) return;

  ($('edit-domain-name') as HTMLInputElement).value = entry.domain;
  ($('edit-domain-port') as HTMLInputElement).value = String(entry.port);
  editHttps = entry.https;
  $('edit-domain-https').classList.toggle('on', editHttps);
  $('edit-modal').style.display = 'flex';
  ($('edit-domain-port') as HTMLInputElement).focus();
}

function closeEditModal(): void {
  $('edit-modal').style.display = 'none';
}

function initEditModal(): void {
  $('edit-domain-https').addEventListener('click', () => {
    editHttps = !editHttps;
    $('edit-domain-https').classList.toggle('on', editHttps);
  });

  $('edit-modal-close').addEventListener('click', closeEditModal);
  $('edit-modal-cancel').addEventListener('click', closeEditModal);

  $('edit-modal').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'edit-modal') closeEditModal();
  });

  $('edit-modal-save').addEventListener('click', async () => {
    const domain = ($('edit-domain-name') as HTMLInputElement).value;
    const port   = parseInt(($('edit-domain-port') as HTMLInputElement).value, 10);

    if (!port || port < 1 || port > 65535) { toast('Enter a valid port (1–65535).', 'error'); return; }

    $('edit-modal-save').setAttribute('disabled', 'true');
    try {
      const res = await api.editDomain(domain, { port, https: editHttps });
      if (!res.success) { toast(res.error ?? 'Edit failed.', 'error'); return; }
      toast(`${domain} updated.`, 'success');
      logEntry(`Updated ${domain} → localhost:${port}`, 'good');
      closeEditModal();
      await loadDomains();
    } catch (e) {
      toast(String(e), 'error');
    } finally {
      $('edit-modal-save').removeAttribute('disabled');
    }
  });

  // Allow Enter key on port field to save
  ($('edit-domain-port') as HTMLInputElement).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('edit-modal-save').click();
    if (e.key === 'Escape') closeEditModal();
  });
}

// ─── Port Scanner ─────────────────────────────────────────────────────────────

function initPortScanner(): void {
  $("btn-scan").addEventListener("click", runPortScan);
}

async function runPortScan(): Promise<void> {
  const btn = $("btn-scan");
  btn.setAttribute("disabled", "true");
  btn.textContent = "Scanning…";
  const grid = $("port-grid");
  grid.innerHTML = `<p style="color:var(--text-3);font-size:13px">Scanning…</p>`;

  try {
    const res = await api.scanPorts();
    if (!res.success) { toast(res.error ?? "Scan failed.", "error"); return; }
    renderPortGrid(res.data ?? []);
    logEntry(`Port scan complete. ${(res.data ?? []).filter((p) => p.inUse).length} services detected.`, "info");
  } catch (e) {
    toast(String(e), "error");
  } finally {
    btn.removeAttribute("disabled");
    btn.textContent = "Scan Now";
  }
}

function renderPortGrid(results: PortScanResult[]): void {
  const grid = $("port-grid");
  if (!results.length) { grid.innerHTML = `<p style="color:var(--text-3);font-size:13px">No ports scanned.</p>`; return; }

  grid.innerHTML = results.map((r) => `
    <div class="port-item ${r.inUse ? "in-use" : "free"}">
      <span class="port-number">${r.port}</span>
      <span class="port-status">${r.inUse ? "● Active" : "○ Free"}</span>
    </div>
  `).join("");
}

// ─── Hosts Preview ────────────────────────────────────────────────────────────

async function loadHostsPreview(): Promise<void> {
  const preview = $("hosts-preview");
  preview.textContent = "Loading…";
  const res = await api.getHostsPreview();
  if (!res.success) { preview.textContent = res.error ?? "Error"; return; }
  preview.textContent = res.data ?? "";
}

function initHostsPanel(): void {
  $("btn-refresh-hosts").addEventListener("click", loadHostsPreview);
}

// ─── Backups ──────────────────────────────────────────────────────────────────

async function loadBackups(): Promise<void> {
  const list = $("backup-list");
  list.innerHTML = `<p style="color:var(--text-3);font-size:13px">Loading…</p>`;
  const res = await api.listBackups();
  if (!res.success) { list.innerHTML = `<p style="color:var(--red)">Error loading backups.</p>`; return; }
  renderBackupList(res.data ?? []);
}

function renderBackupList(backups: BackupEntry[]): void {
  const list = $("backup-list");
  if (!backups.length) {
    list.innerHTML = `<p style="color:var(--text-3);font-size:13px">No backups yet.</p>`;
    return;
  }

  list.innerHTML = backups.map((b) => `
    <div class="backup-item">
      <span class="backup-name">${escHtml(b.filename)}</span>
      <span class="backup-size">${formatBytes(b.sizeBytes)}</span>
      <span class="backup-size" style="color:var(--text-3)">${relativeTime(b.createdAt)}</span>
      <button class="btn btn-ghost btn-sm" data-action="restore" data-file="${escHtml(b.filename)}">Restore</button>
    </div>
  `).join("");

  list.querySelectorAll<HTMLElement>("[data-action=restore]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const filename = btn.dataset.file!;
      if (!confirm(`Restore hosts file from "${filename}"?\nCurrent hosts will be overwritten.`)) return;
      const res = await api.restoreBackup(filename);
      if (!res.success) { toast(res.error ?? "Restore failed.", "error"); return; }
      toast("Hosts file restored.", "success");
      logEntry(`Hosts restored from ${filename}.`, "good");
    });
  });
}

function initBackupsPanel(): void {
  $("btn-refresh-backups").addEventListener("click", loadBackups);
}

// ─── Settings ─────────────────────────────────────────────────────────────────

function applyCfgToSettings(cfg: AppConfig): void {
  ($("cfg-dns-port")       as HTMLInputElement).value = String(cfg.dnsPort);
  ($("cfg-wildcard-tld")   as HTMLInputElement).value = cfg.wildcardTld;
  ($("cfg-proxy-port")     as HTMLInputElement).value = String(cfg.proxyPort);

  const httpsToggle     = $("cfg-https-toggle");
  const autostartToggle = $("cfg-autostart-toggle");

  httpsToggle.classList.toggle("on", cfg.httpsEnabled);
  autostartToggle.classList.toggle("on", cfg.autoStart);
}

function initSettings(): void {
  let httpsEnabled = false;
  let autoStart    = false;

  $("cfg-https-toggle").addEventListener("click", () => {
    httpsEnabled = !httpsEnabled;
    $("cfg-https-toggle").classList.toggle("on", httpsEnabled);
  });

  $("cfg-autostart-toggle").addEventListener("click", () => {
    autoStart = !autoStart;
    $("cfg-autostart-toggle").classList.toggle("on", autoStart);
  });

  $("btn-save-settings").addEventListener("click", async () => {
    const patch: Partial<AppConfig> = {
      dnsPort:      parseInt(($("cfg-dns-port") as HTMLInputElement).value, 10)  || 5353,
      wildcardTld:  ($("cfg-wildcard-tld") as HTMLInputElement).value.trim()     || "test",
      proxyPort:    parseInt(($("cfg-proxy-port") as HTMLInputElement).value, 10) || 80,
      httpsEnabled,
      autoStart,
    };

    const res = await api.updateConfig(patch);
    if (!res.success) { toast(res.error ?? "Save failed.", "error"); return; }
    config = res.data as AppConfig;
    toast("Settings saved.", "success");
    logEntry("Settings updated.", "info");
  });
}

// ─── Activity Panel ───────────────────────────────────────────────────────────

function initActivityPanel(): void {
  $("btn-clear-log").addEventListener("click", () => {
    const box = $("activity-log");
    box.innerHTML = `<span class="log-line info">Log cleared.</span>`;
  });
}

// ─── Engine Event Listeners ───────────────────────────────────────────────────

function bindEngineEvents(): void {
  api.onDnsResolved((qname) => {
    logEntry(`DNS resolved: ${qname}`, "good");
  });

  api.onProxyRequest((info) => {
    logEntry(`${info.method} ${info.host} → ${info.target}`, "info");
  });

  api.onEngineError((info) => {
    toast(`${info.engine.toUpperCase()} error: ${info.message}`, "error");
    logEntry(`${info.engine} error: ${info.message}`, "error");

    if (info.engine === "dns") {
      dnsRunning = false;
      updatePill("pill-dns", false);
      $("pill-dns").classList.add("error");
    }
    if (info.engine === "proxy") {
      proxyRunning = false;
      updatePill("pill-proxy", false);
      $("pill-proxy").classList.add("error");
    }
  });

  // Tray-triggered engine toggles need to sync the UI pills
  api.onEngineStatusChange((info) => {
    if (info.engine === "dns") {
      dnsRunning = info.running;
      updatePill("pill-dns", dnsRunning);
      logEntry(`DNS engine ${dnsRunning ? "started" : "stopped"} via tray.`, dnsRunning ? "good" : "warn");
    }
    if (info.engine === "proxy") {
      proxyRunning = info.running;
      updatePill("pill-proxy", proxyRunning);
      logEntry(`Proxy engine ${proxyRunning ? "started" : "stopped"} via tray.`, proxyRunning ? "good" : "warn");
    }
  });
}

// ─── Domain Refresh button ────────────────────────────────────────────────────

function initDomainRefresh(): void {
  $("btn-refresh-domains").addEventListener("click", loadDomains);
}

// ─── Sync mode indicator with loaded config ───────────────────────────────────

async function loadAndApplyConfig(): Promise<void> {
  const res = await api.getConfig();
  if (!res.success || !res.data) return;
  config = res.data;

  // Apply mode button
  $$<HTMLButtonElement>(".mode-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === config!.mode);
  });

  applyCfgToSettings(config);
}

// ─── Bootstrap ───────────────────────────────────────────────────────────────

async function init(): Promise<void> {
  // Resolve the contextBridge API — must run inside Electron with preload
  api = window.devdns;
  if (!api) {
    const msg = "DevDNS OD2 must run inside Electron (preload script not loaded).";
    console.error(msg);
    document.body.innerHTML =
      `<div style="color:#ef4444;padding:40px;font-family:monospace;font-size:14px">${msg}</div>`;
    return;
  }

  try {
    initAnalytics();
    initNav();
    bindPills();
    initModeButtons();
    initAddForm();
    initPortScanner();
    initHostsPanel();
    initBackupsPanel();
    initSettings();
    initActivityPanel();
    initDomainRefresh();
    initEditModal();
    bindEngineEvents();

    // Load initial data in parallel
    await Promise.all([
      loadDomains(),
      loadAndApplyConfig(),
      initPills(),
    ]);

    logEntry("DevDNS OD2 ready.", "good");
  } catch (err) {
    console.error("Init error:", err);
    toast(`Startup error: ${String(err)}`, "error");
  }
}

// Kick off when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

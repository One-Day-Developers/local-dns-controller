import { ipcMain, shell, BrowserWindow } from "electron";
import { IPC, IpcResponse, AppConfig } from "../shared/types";
import { DomainManager } from "./domainManager";
import { HostsManager } from "./hostsManager";
import { DnsEngine } from "./dnsEngine";
import { ProxyEngine } from "./proxyEngine";
import { HttpsEngine } from "./httpsEngine";
import { BackupEngine } from "./backupEngine";
import { PortDetector } from "./portDetector";

// ─── IPC Handlers ─────────────────────────────────────────────────────────────
// All renderer → main communication is registered here.
// Each handler wraps its logic in an IpcResponse envelope so the renderer
// can handle both success and error paths uniformly.

function ok<T>(data?: T): IpcResponse<T> {
  return { success: true, data };
}

function fail(err: unknown): IpcResponse {
  const message = err instanceof Error ? err.message : String(err);
  return { success: false, error: message };
}

export function registerIpcHandlers(deps: {
  domainManager: DomainManager;
  hostsManager:  HostsManager;
  dnsEngine:     DnsEngine;
  proxyEngine:   ProxyEngine;
  httpsEngine:   HttpsEngine;
  backupEngine:  BackupEngine;
  portDetector:  PortDetector;
  config:        AppConfig;
  saveConfig:    (cfg: AppConfig) => Promise<void>;
  win:           () => BrowserWindow | null;
  rebuildTray:   () => void;
}): void {
  const {
    domainManager,
    hostsManager,
    dnsEngine,
    proxyEngine,
    httpsEngine,
    backupEngine,
    portDetector,
    config,
    saveConfig,
    rebuildTray,
  } = deps;

  // ─── Domains ────────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.GET_DOMAINS, async () => {
    try {
      return ok(domainManager.getAll());
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(
    IPC.ADD_DOMAIN,
    async (_event, payload: { subdomain: string; domain: string; port: number; https?: boolean }) => {
      try {
        const full = DomainManager.buildDomain(payload.domain, payload.subdomain);
        const err  = DomainManager.validate(full);
        if (err) return fail(err);

        const entry = await domainManager.add(full, payload.port, payload.https ?? false);

        // Apply to hosts file immediately
        if (config.mode === "hosts") {
          await hostsManager.addHost(entry.domain, entry.ip);
        }

        // Update engine tables
        dnsEngine.setDomains(domainManager.getEnabled());
        proxyEngine.setDomains(domainManager.getEnabled());

        return ok(entry);
      } catch (e) {
        return fail(e);
      }
    }
  );

  ipcMain.handle(IPC.REMOVE_DOMAIN, async (_event, domain: string) => {
    try {
      await hostsManager.removeHost(domain);
      await domainManager.remove(domain);

      dnsEngine.setDomains(domainManager.getEnabled());
      proxyEngine.setDomains(domainManager.getEnabled());

      return ok();
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(IPC.TOGGLE_DOMAIN, async (_event, domain: string) => {
    try {
      const entry = await domainManager.toggle(domain);

      if (config.mode === "hosts") {
        const enabled = domainManager.getEnabled();
        await hostsManager.syncHosts(enabled.map((d) => ({ domain: d.domain, ip: d.ip })));
      }

      dnsEngine.setDomains(domainManager.getEnabled());
      proxyEngine.setDomains(domainManager.getEnabled());

      return ok(entry);
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(
    IPC.EDIT_DOMAIN,
    async (_event, domain: string, patch: { port?: number; https?: boolean }) => {
      try {
        const entry = await domainManager.update(domain, patch);

        // Re-sync hosts file if in hosts mode
        if (config.mode === "hosts") {
          const enabled = domainManager.getEnabled();
          await hostsManager.syncHosts(enabled.map((d) => ({ domain: d.domain, ip: d.ip })));
        }

        dnsEngine.setDomains(domainManager.getEnabled());
        proxyEngine.setDomains(domainManager.getEnabled());

        return ok(entry);
      } catch (e) {
        return fail(e);
      }
    }
  );

  // ─── Config ─────────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.GET_CONFIG, async () => {
    try {
      return ok(config);
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(IPC.UPDATE_CONFIG, async (_event, patch: Partial<AppConfig>) => {
    try {
      const prev = config.mode;
      Object.assign(config, patch);
      await saveConfig(config);

      // If mode changed, sync hosts file
      if (patch.mode && patch.mode !== prev) {
        if (patch.mode === "hosts") {
          const enabled = domainManager.getEnabled();
          await hostsManager.syncHosts(enabled.map((d) => ({ domain: d.domain, ip: d.ip })));
        } else {
          await hostsManager.clearAll();
        }
      }

      // Update wildcard TLD on DNS engine
      if (patch.wildcardTld) {
        dnsEngine.setWildcardTld(patch.wildcardTld);
      }

      return ok(config);
    } catch (e) {
      return fail(e);
    }
  });

  // ─── DNS Engine ──────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.START_DNS, async () => {
    try {
      await dnsEngine.start();
      rebuildTray();
      deps.win()?.webContents.send("engineStatusChange", { engine: "dns", running: true });
      return ok({ running: true, port: 5353 });
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(IPC.STOP_DNS, async () => {
    try {
      await dnsEngine.stop();
      rebuildTray();
      deps.win()?.webContents.send("engineStatusChange", { engine: "dns", running: false });
      return ok({ running: false });
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(IPC.DNS_STATUS, async () => {
    return ok({ running: dnsEngine.isRunning() });
  });

  // ─── Proxy Engine ────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.START_PROXY, async () => {
    try {
      await proxyEngine.start();
      rebuildTray();
      deps.win()?.webContents.send("engineStatusChange", { engine: "proxy", running: true });
      return ok({ running: true });
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(IPC.STOP_PROXY, async () => {
    try {
      await proxyEngine.stop();
      rebuildTray();
      deps.win()?.webContents.send("engineStatusChange", { engine: "proxy", running: false });
      return ok({ running: false });
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(IPC.PROXY_STATUS, async () => {
    return ok({ running: proxyEngine.isRunning() });
  });

  // ─── Port Scanner ────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.SCAN_PORTS, async () => {
    try {
      const results = await portDetector.scan();
      return ok(results);
    } catch (e) {
      return fail(e);
    }
  });

  // ─── Backups ─────────────────────────────────────────────────────────────────

  ipcMain.handle(IPC.LIST_BACKUPS, async () => {
    try {
      const list = await backupEngine.list();
      return ok(list);
    } catch (e) {
      return fail(e);
    }
  });

  ipcMain.handle(IPC.RESTORE_BACKUP, async (_event, filename: string) => {
    try {
      await backupEngine.restore(filename);
      return ok();
    } catch (e) {
      return fail(e);
    }
  });

  // ─── Open in browser ─────────────────────────────────────────────────────────

  ipcMain.handle(IPC.OPEN_DOMAIN, async (_event, domain: string) => {
    try {
      const entry = domainManager.findByDomain(domain);
      const scheme = entry?.https ? "https" : "http";
      await shell.openExternal(`${scheme}://${domain}`);
      return ok();
    } catch (e) {
      return fail(e);
    }
  });

  // ─── Hosts file preview ──────────────────────────────────────────────────────

  ipcMain.handle(IPC.GET_HOSTS_PREVIEW, async () => {
    try {
      const preview = await hostsManager.getPreview();
      return ok(preview);
    } catch (e) {
      return fail(e);
    }
  });
}

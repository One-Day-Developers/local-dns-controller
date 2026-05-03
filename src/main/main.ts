import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  ipcMain,
  dialog,
} from "electron";
import * as path from "path";
import * as fs from "fs-extra";

import { AppConfig } from "../shared/types";
import { domainManager } from "./domainManager";
import { BackupEngine } from "./backupEngine";
import { HostsManager } from "./hostsManager";
import { DnsEngine } from "./dnsEngine";
import { ProxyEngine } from "./proxyEngine";
import { HttpsEngine } from "./httpsEngine";
import { PortDetector } from "./portDetector";
import { registerIpcHandlers } from "./ipcHandlers";
import { isAdmin } from "./elevatedWrite";

// ─── One-time elevation ───────────────────────────────────────────────────────
// In production: if not already admin, re-launch elevated once so every
// subsequent hosts-file write is a plain fs.copyFile — no per-operation UAC.
// Skipped in dev mode (--dev) and when already re-launched (--elevated).
const _isDev       = process.argv.includes("--dev");
const _isElevated  = process.argv.includes("--elevated");

if (process.platform === "win32" && !_isDev && !_isElevated && !isAdmin()) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { exec: sudoExec } = require("sudo-prompt") as typeof import("sudo-prompt");
  // Pass --elevated so the re-launched admin process skips this block.
  const args = [...process.argv.slice(1), "--elevated"].map((a) => `"${a}"`).join(" ");
  const cmd  = `"${process.execPath}" ${args}`;
  sudoExec(cmd, { name: "DevDNS OD2" }, () => { /* ignore relaunch errors */ });
  app.exit(0);
}

// ─── Constants ───────────────────────────────────────────────────────────────

const CONFIG_FILE = path.join(app.getPath("userData"), "config", "app-config.json");
const IS_DEV = process.argv.includes("--dev");

// ─── Default Config ───────────────────────────────────────────────────────────

const DEFAULT_CONFIG: AppConfig = {
  mode:           "hosts",
  dnsPort:        5353,
  proxyPort:      80,
  wildcardTld:    "test",
  autoStart:      false,
  httpsEnabled:   false,
};

// ─── State ───────────────────────────────────────────────────────────────────

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let config: AppConfig = { ...DEFAULT_CONFIG };

// ─── Engines ─────────────────────────────────────────────────────────────────

const backupEngine  = new BackupEngine();
const hostsManager  = new HostsManager(backupEngine);
const dnsEngine     = new DnsEngine({ port: config.dnsPort, wildcardTld: config.wildcardTld });
const proxyEngine   = new ProxyEngine({ httpPort: config.proxyPort });
const httpsEngine   = new HttpsEngine();
const portDetector  = new PortDetector();

// ─── Config persistence ───────────────────────────────────────────────────────

async function loadConfig(): Promise<void> {
  try {
    if (await fs.pathExists(CONFIG_FILE)) {
      const raw = await fs.readFile(CONFIG_FILE, "utf-8");
      config = { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    }
  } catch {
    config = { ...DEFAULT_CONFIG };
  }
}

async function saveConfig(cfg: AppConfig): Promise<void> {
  await fs.ensureDir(path.dirname(CONFIG_FILE));
  await fs.writeFile(CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf-8");
  Object.assign(config, cfg);
}

// ─── Window ───────────────────────────────────────────────────────────────────

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width:           960,
    height:          700,
    minWidth:        800,
    minHeight:       580,
    title:           "DevDNS OD2",
    backgroundColor: "#0f172a",
    show:            false,
    frame:           true,
    webPreferences:  {
      nodeIntegration:   false,
      contextIsolation:  true,
      sandbox:           false,   // required: allows preload to require() local modules
      preload:           path.join(__dirname, "preload.js"),
      devTools:          IS_DEV,
    },
  });

  win.loadFile(path.join(__dirname, "../renderer/index.html"));

  win.once("ready-to-show", () => win.show());

  win.on("close", (e) => {
    // Minimise to tray instead of quitting
    if (tray && process.platform !== "darwin") {
      e.preventDefault();
      win.hide();
    }
  });

  if (IS_DEV) {
    win.webContents.openDevTools();
  }

  // Forward engine events to renderer
  dnsEngine.on("resolved", (qname: string) => {
    win.webContents.send("dnsResolved", qname);
  });

  proxyEngine.on("request", (info: { host: string; target: string; method: string }) => {
    win.webContents.send("proxyRequest", info);
  });

  dnsEngine.on("error", (err: Error) => {
    win.webContents.send("engineError", { engine: "dns", message: err.message });
  });

  proxyEngine.on("proxyError", (err: Error) => {
    win.webContents.send("engineError", { engine: "proxy", message: err.message });
  });

  return win;
}

function buildTrayMenu(): Menu {
  const dnsRunning   = dnsEngine.isRunning();
  const proxyRunning = proxyEngine.isRunning();

  return Menu.buildFromTemplate([
    {
      label: "Open DevDNS OD2",
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    { type: "separator" },
    {
      label: dnsRunning ? "⚡ Stop DNS Engine" : "▶ Start DNS Engine",
      click: async () => {
        try {
          if (dnsEngine.isRunning()) {
            await dnsEngine.stop();
            mainWindow?.webContents.send("engineStatusChange", { engine: "dns", running: false });
          } else {
            await dnsEngine.start();
            mainWindow?.webContents.send("engineStatusChange", { engine: "dns", running: true });
          }
        } catch (e) {
          console.error("Tray DNS toggle error:", e);
        }
        rebuildTray();
      },
    },
    {
      label: proxyRunning ? "⚡ Stop Proxy Engine" : "▶ Start Proxy Engine",
      click: async () => {
        try {
          if (proxyEngine.isRunning()) {
            await proxyEngine.stop();
            mainWindow?.webContents.send("engineStatusChange", { engine: "proxy", running: false });
          } else {
            await proxyEngine.start();
            mainWindow?.webContents.send("engineStatusChange", { engine: "proxy", running: true });
          }
        } catch (e) {
          console.error("Tray proxy toggle error:", e);
        }
        rebuildTray();
      },
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        tray?.destroy();
        app.exit(0);
      },
    },
  ]);
}

function rebuildTray(): void {
  if (!tray) return;
  tray.setContextMenu(buildTrayMenu());

  // Update tooltip to reflect running state
  const d = dnsEngine.isRunning()   ? "DNS ✓" : "DNS ✗";
  const p = proxyEngine.isRunning() ? "Proxy ✓" : "Proxy ✗";
  tray.setToolTip(`DevDNS OD2 — ${d}  ${p}`);
}

function buildTray(): void {
  try {
    const iconPath = path.join(__dirname, "../../assets/tray-icon.png");
    const icon = fs.existsSync(iconPath)
      ? nativeImage.createFromPath(iconPath)
      : nativeImage.createEmpty();

    tray = new Tray(icon);
    rebuildTray();

    tray.on("click", () => {
      mainWindow?.show();
      mainWindow?.focus();
    });
  } catch {
    // Tray creation may fail in some environments — non-fatal.
  }
}

// ─── App Lifecycle ────────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  try {
    // Load config first
    await loadConfig();

    // Apply config to engines
    dnsEngine.setWildcardTld(config.wildcardTld);

    // Init persistent services
    await backupEngine.init();
    await httpsEngine.init();
    await domainManager.init();

    // Populate engine domain tables
    dnsEngine.setDomains(domainManager.getEnabled());
    proxyEngine.setDomains(domainManager.getEnabled());

    // Auto-start services if configured
    if (config.autoStart) {
      try { await dnsEngine.start(); }   catch (e) { console.error("DNS autostart failed:", e); }
      try { await proxyEngine.start(); } catch (e) { console.error("Proxy autostart failed:", e); }
    }

    // Register all IPC handlers
    registerIpcHandlers({
      domainManager,
      hostsManager,
      dnsEngine,
      proxyEngine,
      httpsEngine,
      backupEngine,
      portDetector,
      config,
      saveConfig,
      win: () => mainWindow,
      rebuildTray,
    });

    // Create UI
    mainWindow = createWindow();
    buildTray();

    // macOS conventions
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow();
      } else {
        mainWindow?.show();
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    dialog.showErrorBox("DevDNS OD2 — Startup Error", msg);
    app.quit();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    // Don't quit when tray is active
    if (!tray) app.quit();
  }
});

app.on("before-quit", async () => {
  try {
    await dnsEngine.stop();
    await proxyEngine.stop();
  } catch {
    // best-effort cleanup
  }
});

// ─── Security: block all new-window navigations ───────────────────────────────

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event, url) => {
    const appUrl = mainWindow?.webContents.getURL();
    if (url !== appUrl) event.preventDefault();
  });
});

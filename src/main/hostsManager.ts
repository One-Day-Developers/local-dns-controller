import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import { exec } from "child_process";
import { elevatedCopy } from "./elevatedWrite";
import { BackupEngine } from "./backupEngine";

/** Flush the OS DNS resolver cache after a hosts-file change. Fire-and-forget. */
function flushDnsCache(): void {
  const cmd =
    process.platform === "win32" ? "ipconfig /flushdns" :
    process.platform === "darwin" ? "dscacheutil -flushcache; killall -HUP mDNSResponder" :
    "systemd-resolve --flush-caches || resolvectl flush-caches || true";
  exec(cmd, () => { /* best-effort */ });
}

// ─── Hosts Manager ───────────────────────────────────────────────────────────
// Safely edits the system hosts file.
// All managed entries are bracketed by sentinel comments so only
// DevDNS OD2 content is ever touched.
//
// On Windows, writing to the hosts file requires administrator privileges.
// We write new content to a temp file in os.tmpdir() (always writable),
// then use elevatedCopy() to perform an elevated copy to the real hosts path.

const SENTINEL_START = "# DevDNS OD2 START";
const SENTINEL_END   = "# DevDNS OD2 END";

function getHostsPath(): string {
  if (process.platform === "win32") {
    return path.join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "drivers",
      "etc",
      "hosts"
    );
  }
  return "/etc/hosts";
}

function getTmpPath(): string {
  return path.join(os.tmpdir(), "devdns-hosts.tmp");
}

export class HostsManager {
  private readonly hostsPath: string;
  private backup: BackupEngine;

  constructor(backup: BackupEngine) {
    this.hostsPath = getHostsPath();
    this.backup    = backup;
  }

  // ─── Read ───────────────────────────────────────────────────────────────────
  // Reading the hosts file does NOT require admin on Windows.

  async readRaw(): Promise<string> {
    return fs.readFile(this.hostsPath, "utf-8");
  }

  async listHosts(): Promise<string[]> {
    const content = await this.readRaw();
    return this.extractManagedLines(content);
  }

  async getPreview(): Promise<string> {
    return this.readRaw();
  }

  // ─── Write ──────────────────────────────────────────────────────────────────

  async addHost(domain: string, ip = "127.0.0.1"): Promise<void> {
    await this.backup.create();
    const content  = await this.readRaw();
    const existing = this.extractManagedLines(content);

    const line = `${ip} ${domain}`;
    if (existing.includes(line)) return;

    existing.push(line);
    await this.writeManaged(content, existing);
  }

  async removeHost(domain: string): Promise<void> {
    await this.backup.create();
    const content  = await this.readRaw();
    const existing = this.extractManagedLines(content);
    const updated  = existing.filter(
      (l) => !l.toLowerCase().endsWith(` ${domain.toLowerCase()}`)
    );
    await this.writeManaged(content, updated);
  }

  async syncHosts(domains: Array<{ domain: string; ip: string }>): Promise<void> {
    await this.backup.create();
    const content = await this.readRaw();
    const lines   = domains.map((d) => `${d.ip} ${d.domain}`);
    await this.writeManaged(content, lines);
  }

  async clearAll(): Promise<void> {
    await this.backup.create();
    const content = await this.readRaw();
    await this.writeManaged(content, []);
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private extractManagedLines(content: string): string[] {
    const lines = content.split("\n");
    const start = lines.findIndex((l) => l.trim() === SENTINEL_START);
    const end   = lines.findIndex((l) => l.trim() === SENTINEL_END);

    if (start === -1 || end === -1 || end <= start) return [];

    return lines
      .slice(start + 1, end)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#"));
  }

  private async writeManaged(original: string, entries: string[]): Promise<void> {
    const lines = original.split("\n");
    const start = lines.findIndex((l) => l.trim() === SENTINEL_START);
    const end   = lines.findIndex((l) => l.trim() === SENTINEL_END);

    const block = [SENTINEL_START, ...entries, SENTINEL_END];

    let updatedLines: string[];
    if (start !== -1 && end !== -1 && end > start) {
      updatedLines = [...lines.slice(0, start), ...block, ...lines.slice(end + 1)];
    } else {
      updatedLines = [...lines, "", ...block, ""];
    }

    const newContent = updatedLines.join("\n");
    const tmpPath    = getTmpPath();

    // 1. Write to a temp file the current user can always write to.
    await fs.writeFile(tmpPath, newContent, "utf-8");

    try {
      // 2. Elevated copy: tmp → real hosts file (triggers UAC on Windows).
      await elevatedCopy(tmpPath, this.hostsPath);
      // 3. Flush DNS cache so the OS picks up the new entry immediately.
      flushDnsCache();
    } finally {
      // 4. Clean up temp file regardless of outcome.
      await fs.remove(tmpPath).catch(() => undefined);
    }
  }
}

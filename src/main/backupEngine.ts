import * as fs from "fs-extra";
import * as path from "path";
import { app } from "electron";
import { BackupEntry } from "../shared/types";
import { elevatedCopy } from "./elevatedWrite";

// ─── Backup Engine ───────────────────────────────────────────────────────────
// Creates timestamped snapshots of the hosts file before any modification.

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

export class BackupEngine {
  private readonly backupDir: string;
  private readonly hostsPath: string;

  constructor() {
    this.backupDir = path.join(app.getPath("userData"), "backups");
    this.hostsPath = getHostsPath();
  }

  async init(): Promise<void> {
    await fs.ensureDir(this.backupDir);
  }

  // ─── Create ─────────────────────────────────────────────────────────────────

  async create(): Promise<BackupEntry> {
    await fs.ensureDir(this.backupDir);

    const now = new Date();
    const stamp = now
      .toISOString()
      .replace(/[:.]/g, "-")
      .replace("T", "_")
      .slice(0, 19);

    const filename = `hosts_backup_${stamp}.txt`;
    const dest = path.join(this.backupDir, filename);

    await fs.copyFile(this.hostsPath, dest);
    const stat = await fs.stat(dest);

    const entry: BackupEntry = {
      filename,
      path: dest,
      createdAt: now.toISOString(),
      sizeBytes: stat.size,
    };

    return entry;
  }

  // ─── List ────────────────────────────────────────────────────────────────────

  async list(): Promise<BackupEntry[]> {
    await fs.ensureDir(this.backupDir);
    const files = await fs.readdir(this.backupDir);
    const backups: BackupEntry[] = [];

    for (const filename of files.filter((f) => f.endsWith(".txt")).sort().reverse()) {
      const fullPath = path.join(this.backupDir, filename);
      try {
        const stat = await fs.stat(fullPath);
        backups.push({
          filename,
          path: fullPath,
          createdAt: stat.mtime.toISOString(),
          sizeBytes: stat.size,
        });
      } catch {
        // skip unreadable files
      }
    }

    return backups;
  }

  // ─── Restore ─────────────────────────────────────────────────────────────────

  async restore(filename: string): Promise<void> {
    const src = path.join(this.backupDir, filename);
    if (!(await fs.pathExists(src))) {
      throw new Error(`Backup file not found: ${filename}`);
    }
    // Backup files live in userData (no elevation needed to read).
    // Writing to hosts requires elevation on Windows.
    await elevatedCopy(src, this.hostsPath);
  }

  // ─── Prune ───────────────────────────────────────────────────────────────────
  // Keep only the most recent N backups to prevent disk fill.

  async prune(keep = 20): Promise<void> {
    const backups = await this.list();
    const toDelete = backups.slice(keep);
    for (const b of toDelete) {
      await fs.remove(b.path);
    }
  }
}

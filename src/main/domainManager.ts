import * as fs from "fs-extra";
import * as path from "path";
import { app } from "electron";
import { DomainEntry } from "../shared/types";

// ─── Domain Manager ──────────────────────────────────────────────────────────
// Responsible for CRUD operations on domain entries,
// persisted as JSON to the user's app data directory.

const CONFIG_DIR = path.join(app.getPath("userData"), "config");
const DOMAINS_FILE = path.join(CONFIG_DIR, "domains.json");

export class DomainManager {
  private domains: DomainEntry[] = [];
  private initialized = false;

  async init(): Promise<void> {
    await fs.ensureDir(CONFIG_DIR);

    if (await fs.pathExists(DOMAINS_FILE)) {
      try {
        const raw = await fs.readFile(DOMAINS_FILE, "utf-8");
        this.domains = JSON.parse(raw) as DomainEntry[];
      } catch {
        this.domains = [];
      }
    } else {
      this.domains = [];
      await this.persist();
    }

    this.initialized = true;
  }

  private requireInit(): void {
    if (!this.initialized) {
      throw new Error("DomainManager not initialized. Call init() first.");
    }
  }

  // ─── Read ───────────────────────────────────────────────────────────────────

  getAll(): DomainEntry[] {
    this.requireInit();
    return [...this.domains];
  }

  getEnabled(): DomainEntry[] {
    return this.getAll().filter((d) => d.enabled);
  }

  findByDomain(domain: string): DomainEntry | undefined {
    this.requireInit();
    return this.domains.find(
      (d) => d.domain.toLowerCase() === domain.toLowerCase()
    );
  }

  // ─── Write ──────────────────────────────────────────────────────────────────

  async add(
    domain: string,
    port: number,
    https = false
  ): Promise<DomainEntry> {
    this.requireInit();

    if (this.findByDomain(domain)) {
      throw new Error(`Domain "${domain}" already exists.`);
    }

    const entry: DomainEntry = {
      id: this.generateId(),
      domain: domain.toLowerCase().trim(),
      ip: "127.0.0.1",
      port,
      enabled: true,
      https,
      createdAt: new Date().toISOString(),
    };

    this.domains.push(entry);
    await this.persist();
    return entry;
  }

  async remove(domain: string): Promise<void> {
    this.requireInit();
    const before = this.domains.length;
    this.domains = this.domains.filter(
      (d) => d.domain.toLowerCase() !== domain.toLowerCase()
    );
    if (this.domains.length === before) {
      throw new Error(`Domain "${domain}" not found.`);
    }
    await this.persist();
  }

  async toggle(domain: string): Promise<DomainEntry> {
    this.requireInit();
    const entry = this.findByDomain(domain);
    if (!entry) {
      throw new Error(`Domain "${domain}" not found.`);
    }
    entry.enabled = !entry.enabled;
    await this.persist();
    return entry;
  }

  async update(domain: string, patch: Partial<DomainEntry>): Promise<DomainEntry> {
    this.requireInit();
    const entry = this.findByDomain(domain);
    if (!entry) {
      throw new Error(`Domain "${domain}" not found.`);
    }
    Object.assign(entry, patch, { domain: entry.domain });
    await this.persist();
    return entry;
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  /**
   * Build a full domain string from parts.
   * buildDomain("example.com", "blog") → "blog.example.com"
   * buildDomain("example.com", "")    → "example.com"
   */
  static buildDomain(baseDomain: string, subdomain: string): string {
    const base = baseDomain.trim().toLowerCase();
    const sub = subdomain.trim().toLowerCase();
    return sub ? `${sub}.${base}` : base;
  }

  /**
   * Validate that a domain string looks reasonable.
   */
  static validate(domain: string): string | null {
    const trimmed = domain.trim();
    if (!trimmed) return "Domain cannot be empty.";
    if (!/^[a-z0-9]([a-z0-9-]*\.)+[a-z0-9-]+$/.test(trimmed)) {
      return `"${trimmed}" is not a valid domain name.`;
    }
    return null;
  }

  private async persist(): Promise<void> {
    await fs.ensureDir(CONFIG_DIR);
    await fs.writeFile(DOMAINS_FILE, JSON.stringify(this.domains, null, 2), "utf-8");
  }

  private generateId(): string {
    // Simple timestamp-based ID without uuid dependency
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

export const domainManager = new DomainManager();

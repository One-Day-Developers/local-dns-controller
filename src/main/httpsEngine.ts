import * as path from "path";
import * as fs from "fs-extra";
import * as child_process from "child_process";
import { app } from "electron";
import { EventEmitter } from "events";

// ─── HTTPS Engine ─────────────────────────────────────────────────────────────
// Manages local HTTPS certificates using mkcert.
// mkcert must be available on PATH or installed by the user.

export interface CertPaths {
  certFile: string;
  keyFile:  string;
}

export class HttpsEngine extends EventEmitter {
  private readonly certDir: string;

  constructor() {
    super();
    this.certDir = path.join(app.getPath("userData"), "certs");
  }

  async init(): Promise<void> {
    await fs.ensureDir(this.certDir);
  }

  // ─── mkcert availability ─────────────────────────────────────────────────────

  async isMkcertAvailable(): Promise<boolean> {
    return new Promise((resolve) => {
      child_process.exec("mkcert -version", (err) => resolve(!err));
    });
  }

  // ─── Install CA ───────────────────────────────────────────────────────────────

  async installCA(): Promise<void> {
    return new Promise((resolve, reject) => {
      child_process.exec("mkcert -install", (err, _stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve();
      });
    });
  }

  // ─── Generate cert for domain(s) ─────────────────────────────────────────────

  async generateCert(domains: string[]): Promise<CertPaths> {
    if (!domains.length) throw new Error("At least one domain required.");

    const slug = domains[0].replace(/[^a-z0-9-]/gi, "_");
    const certFile = path.join(this.certDir, `${slug}.pem`);
    const keyFile  = path.join(this.certDir, `${slug}-key.pem`);

    const args = [...domains, `-cert-file`, certFile, `-key-file`, keyFile];
    const cmd  = `mkcert ${args.map((a) => `"${a}"`).join(" ")}`;

    return new Promise((resolve, reject) => {
      const proc = child_process.exec(cmd, { cwd: this.certDir }, (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(stderr || err.message));
          return;
        }
        resolve({ certFile, keyFile });
      });

      proc.stdout?.on("data", (d: string) => this.emit("log", d.toString()));
      proc.stderr?.on("data", (d: string) => this.emit("log", d.toString()));
    });
  }

  // ─── Check cert existence ────────────────────────────────────────────────────

  async certExists(domain: string): Promise<boolean> {
    const slug     = domain.replace(/[^a-z0-9-]/gi, "_");
    const certFile = path.join(this.certDir, `${slug}.pem`);
    const keyFile  = path.join(this.certDir, `${slug}-key.pem`);
    return (await fs.pathExists(certFile)) && (await fs.pathExists(keyFile));
  }

  getCertPaths(domain: string): CertPaths {
    const slug = domain.replace(/[^a-z0-9-]/gi, "_");
    return {
      certFile: path.join(this.certDir, `${slug}.pem`),
      keyFile:  path.join(this.certDir, `${slug}-key.pem`),
    };
  }

  // ─── List certs ──────────────────────────────────────────────────────────────

  async listCerts(): Promise<string[]> {
    const files = await fs.readdir(this.certDir);
    return files
      .filter((f) => f.endsWith(".pem") && !f.endsWith("-key.pem"))
      .map((f) => f.replace(/\.pem$/, "").replace(/_/g, "."));
  }
}

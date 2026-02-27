import * as http from "http";
import * as https from "https";
import * as fs from "fs-extra";
import * as path from "path";
import httpProxy from "http-proxy";
import { EventEmitter } from "events";
import { DomainEntry } from "../shared/types";

// ─── Proxy Engine ─────────────────────────────────────────────────────────────
// An HTTP (and optionally HTTPS) reverse proxy that routes incoming requests
// to the correct local service port based on the Host header.

export interface ProxyEngineOptions {
  httpPort?: number;
  httpsPort?: number;
  certFile?: string;
  keyFile?: string;
}

export class ProxyEngine extends EventEmitter {
  private proxy: httpProxy;
  private httpServer: http.Server | null = null;
  private httpsServer: https.Server | null = null;
  private domains: DomainEntry[] = [];
  private running = false;
  private opts: Required<ProxyEngineOptions>;

  constructor(opts: ProxyEngineOptions = {}) {
    super();
    this.opts = {
      httpPort:  opts.httpPort  ?? 80,
      httpsPort: opts.httpsPort ?? 443,
      certFile:  opts.certFile  ?? "",
      keyFile:   opts.keyFile   ?? "",
    };

    this.proxy = httpProxy.createProxyServer({
      changeOrigin: true,
      xfwd: true,
    });

    this.proxy.on("error", (err: Error, _req, res) => {
      this.emit("proxyError", err);
      if (res instanceof http.ServerResponse && !res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end(`DevDNS OD2 Proxy Error: ${err.message}`);
      }
    });
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    if (this.running) return;

    this.httpServer = http.createServer((req, res) => {
      this.handle(req, res);
    });

    await this.listenAsync(this.httpServer, this.opts.httpPort);

    // Start HTTPS server only if cert files are provided
    if (this.opts.certFile && this.opts.keyFile) {
      try {
        const cert = await fs.readFile(this.opts.certFile);
        const key  = await fs.readFile(this.opts.keyFile);

        this.httpsServer = https.createServer({ cert, key }, (req, res) => {
          this.handle(req, res);
        });

        await this.listenAsync(this.httpsServer, this.opts.httpsPort);
      } catch (err) {
        this.emit("error", new Error(`HTTPS server failed to start: ${(err as Error).message}`));
      }
    }

    this.running = true;
    this.emit("started", { http: this.opts.httpPort, https: this.opts.httpsPort });
  }

  async stop(): Promise<void> {
    if (!this.running) return;

    const close = (server: http.Server | https.Server): Promise<void> =>
      new Promise((resolve) => server.close(() => resolve()));

    if (this.httpServer) await close(this.httpServer);
    if (this.httpsServer) await close(this.httpsServer);

    this.httpServer  = null;
    this.httpsServer = null;
    this.running = false;
    this.emit("stopped");
  }

  isRunning(): boolean {
    return this.running;
  }

  // ─── Domain Management ──────────────────────────────────────────────────────

  setDomains(domains: DomainEntry[]): void {
    this.domains = domains;
  }

  // ─── Request Handling ────────────────────────────────────────────────────────

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const host = (req.headers.host ?? "").split(":")[0].toLowerCase();
    const entry = this.findEntry(host);

    if (!entry) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end(
        `DevDNS OD2: No mapping found for "${host}".\n` +
        `Registered domains: ${this.domains.map((d) => d.domain).join(", ") || "none"}`
      );
      return;
    }

    const protocol = entry.https ? "https" : "http";
    const target = `${protocol}://localhost:${entry.port}`;

    this.emit("request", { host, target, method: req.method ?? "GET" });

    this.proxy.web(req, res, { target, secure: false });
  }

  private findEntry(host: string): DomainEntry | undefined {
    return this.domains.find(
      (d) => d.enabled && d.domain.toLowerCase() === host
    );
  }

  // ─── Utility ─────────────────────────────────────────────────────────────────

  private listenAsync(server: http.Server | https.Server, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve());
    });
  }

  updateSslCerts(certFile: string, keyFile: string): void {
    this.opts.certFile = certFile;
    this.opts.keyFile  = keyFile;
  }
}

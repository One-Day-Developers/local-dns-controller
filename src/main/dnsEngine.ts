import * as dns2 from "dns2";
import type { Packet as DnsPacket } from "dns2";
import { EventEmitter } from "events";
import { DomainEntry } from "../shared/types";

// ─── DNS Engine ───────────────────────────────────────────────────────────────
// Runs a local DNS server on UDP/TCP port 5353 (configurable).
// Resolves any registered domain or wildcard TLD to 127.0.0.1.

type Dns2Server = ReturnType<typeof dns2.createServer>;

export interface DnsEngineOptions {
  port?: number;
  wildcardTld?: string;   // e.g. "test" makes *.test resolve to 127.0.0.1
}

export class DnsEngine extends EventEmitter {
  private server: Dns2Server | null = null;
  private port: number;
  private wildcardTld: string;
  private running = false;
  private domains: DomainEntry[] = [];

  constructor(opts: DnsEngineOptions = {}) {
    super();
    this.port = opts.port ?? 5353;
    this.wildcardTld = opts.wildcardTld ?? "test";
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    if (this.running) return;

    return new Promise((resolve, reject) => {
      try {
        this.server = dns2.createServer({
          udp: true,
          tcp: true,
          handle: (request: DnsPacket, send: (r: DnsPacket) => void, _rinfo: unknown) => {
            const response = dns2.Packet.createResponseFromRequest(request);
            const [question] = request.questions;

            if (!question) {
              send(response);
              return;
            }

            const qname = question.name.toLowerCase().replace(/\.$/, "");

            if (this.shouldResolve(qname)) {
              response.answers.push({
                name: question.name,
                type: dns2.Packet.TYPE.A,
                class: dns2.Packet.CLASS.IN,
                ttl: 30,
                address: "127.0.0.1",
              } as dns2.DnsAnswer);
              this.emit("resolved", qname);
            } else {
              // Forward unknown queries to system DNS (8.8.8.8)
              this.forwardQuery(question.name, response).then(() => send(response)).catch(() => send(response));
              return;
            }

            send(response);
          },
        });

        this.server.on("error", (err: Error) => {
          this.emit("error", err);
        });

        this.server.listen({ udp: { port: this.port }, tcp: { port: this.port } });
        this.running = true;
        this.emit("started", this.port);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  }

  async stop(): Promise<void> {
    if (!this.running || !this.server) return;

    return new Promise((resolve) => {
      try {
        this.server!.close();
      } catch {
        // ignore close errors
      }
      this.server = null;
      this.running = false;
      this.emit("stopped");
      resolve();
    });
  }

  isRunning(): boolean {
    return this.running;
  }

  // ─── Domain Management ──────────────────────────────────────────────────────

  setDomains(domains: DomainEntry[]): void {
    this.domains = domains;
  }

  setWildcardTld(tld: string): void {
    this.wildcardTld = tld.replace(/^\./, "");
  }

  // ─── Resolution Logic ────────────────────────────────────────────────────────

  private shouldResolve(qname: string): boolean {
    // 1. Wildcard TLD match: anything ending in .{tld}
    if (this.wildcardTld && qname.endsWith(`.${this.wildcardTld}`)) {
      return true;
    }
    // Single-label wildcard tld (e.g. "shop.test" where tld = "test")
    if (this.wildcardTld && qname === this.wildcardTld) {
      return true;
    }

    // 2. Exact domain match from enabled entries
    return this.domains.some(
      (d) => d.enabled && d.domain.toLowerCase() === qname
    );
  }

  private async forwardQuery(
    name: string,
    response: dns2.Packet
  ): Promise<void> {
    try {
      const resolver = new dns2.Resolver({ nameServers: ["8.8.8.8"] });
      const result = await resolver.resolveA(name);
      for (const ans of result.answers) {
        response.answers.push(ans);
      }
    } catch {
      // silently fail — response will have no answers
    }
  }
}

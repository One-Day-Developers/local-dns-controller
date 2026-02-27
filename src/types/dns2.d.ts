// Type declarations for dns2
declare module "dns2" {
  import { EventEmitter } from "events";

  interface DnsQuestion {
    name: string;
    type: number;
    class: number;
  }

  interface DnsAnswer {
    name: string;
    type: number;
    class: number;
    ttl: number;
    address?: string;
    [key: string]: unknown;
  }

  class Packet {
    questions: DnsQuestion[];
    answers:   DnsAnswer[];

    static createResponseFromRequest(request: Packet): Packet;

    static readonly TYPE: {
      readonly A:     1;
      readonly NS:    2;
      readonly CNAME: 5;
      readonly MX:    15;
      readonly AAAA:  28;
      readonly SRV:   33;
      readonly TXT:   16;
    };

    static readonly CLASS: {
      readonly IN: 1;
    };
  }

  interface ServerOptions {
    udp?: boolean | { port?: number };
    tcp?: boolean | { port?: number };
    handle?: (request: Packet, send: (response: Packet) => void, rinfo: unknown) => void;
  }

  interface ListenOptions {
    udp?: { port: number; address?: string };
    tcp?: { port: number; address?: string };
  }

  class DnsServer extends EventEmitter {
    listen(opts: ListenOptions): void;
    close(): void;
  }

  interface ResolverOptions {
    nameServers?: string[];
    port?: number;
    recursive?: boolean;
  }

  class Resolver {
    constructor(opts?: ResolverOptions);
    resolveA(name: string): Promise<{ answers: DnsAnswer[] }>;
    resolveAAAA(name: string): Promise<{ answers: DnsAnswer[] }>;
    resolveMX(name: string): Promise<{ answers: DnsAnswer[] }>;
  }

  function createServer(opts?: ServerOptions): DnsServer;

  export { Packet, DnsServer, Resolver, createServer };
  export type { DnsQuestion, DnsAnswer, ServerOptions, ListenOptions, ResolverOptions };
}

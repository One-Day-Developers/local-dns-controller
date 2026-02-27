import detectPort from "detect-port";
import { PortScanResult } from "../shared/types";

// ─── Port Detector ───────────────────────────────────────────────────────────
// Scans a list of well-known ports to find locally running services.

const WELL_KNOWN_PORTS = [3000, 3001, 4000, 4200, 5000, 5173, 8000, 8080, 8888, 9000];

export class PortDetector {
  /**
   * Scan a list of ports.  `detect-port` returns the same port if it is FREE,
   * or a different (available) port if it is IN USE.
   */
  async scan(ports: number[] = WELL_KNOWN_PORTS): Promise<PortScanResult[]> {
    const results: PortScanResult[] = [];

    await Promise.all(
      ports.map(async (port) => {
        try {
          const available = await detectPort(port);
          results.push({
            port,
            inUse: available !== port,
          });
        } catch {
          results.push({ port, inUse: false });
        }
      })
    );

    // Sort by port number
    return results.sort((a, b) => a.port - b.port);
  }

  async isPortInUse(port: number): Promise<boolean> {
    const available = await detectPort(port);
    return available !== port;
  }

  async findFreePort(startFrom: number): Promise<number> {
    return detectPort(startFrom);
  }

  static getWellKnownPorts(): number[] {
    return [...WELL_KNOWN_PORTS];
  }
}

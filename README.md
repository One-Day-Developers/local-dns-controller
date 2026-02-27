# DevDNS OD2

**Local DNS Controller for all development stacks.**

Map any domain or subdomain to localhost with hosts file automation, a local DNS server, wildcard domains, port routing, and HTTPS support.

Works with Node.js, PHP, Python, Java, Docker, APIs, and static sites.

---

## Quick Start

```bash
# Install dependencies
npm install

# Build and launch (development)
npm run dev

# Build only
npm run build

# Package for distribution
npm run dist:win
```

---

## Requirements

- **Node.js 20+**
- **Electron 30+** (installed automatically)
- **Run as Administrator** on Windows (required for hosts file editing and DNS port 5353)
- **mkcert** (optional — required only for HTTPS support)

### Install mkcert (optional)

```bash
# Windows (via Chocolatey)
choco install mkcert

# macOS (via Homebrew)
brew install mkcert
```

---

## Architecture

```
Electron UI
    │
    ├── Renderer Process (src/renderer/)
    │     ├── index.html   — UI shell
    │     ├── app.ts       — All UI logic
    │     └── style.css    — Dark theme
    │
    └── Main Process (src/main/)
          ├── main.ts           — App entry, BrowserWindow, Tray
          ├── preload.ts        — contextBridge API
          ├── ipcHandlers.ts    — IPC channel registrations
          ├── domainManager.ts  — CRUD for domain entries (domains.json)
          ├── hostsManager.ts   — Safe /etc/hosts editing
          ├── dnsEngine.ts      — Local DNS server (dns2, port 5353)
          ├── proxyEngine.ts    — HTTP/HTTPS reverse proxy (http-proxy)
          ├── httpsEngine.ts    — Certificate management (mkcert)
          ├── backupEngine.ts   — Timestamped hosts backups
          └── portDetector.ts   — Scan well-known local ports
```

---

## Modes

| Mode      | Description                                      |
|-----------|--------------------------------------------------|
| Hosts     | Edits the system hosts file directly             |
| DNS       | Runs a local DNS server on port 5353             |
| Wildcard  | `*.test` → `127.0.0.1` via DNS (no per-domain config needed) |

---

## Example

Add:
- Subdomain: `blog`
- Domain: `example.com`
- Port: `3000`

Result: `blog.example.com` routes to `localhost:3000` locally.

---

## Data Storage

All data is stored in the Electron `userData` folder:

```
Windows:  %APPDATA%\DevDNS OD2\
  ├── config/
  │     ├── domains.json      — Domain entries
  │     └── app-config.json   — Application settings
  ├── backups/                — Timestamped hosts file backups
  └── certs/                  — mkcert-generated certificates
```

---

## Security

- Only entries between `# DevDNS OD2 START` and `# DevDNS OD2 END` are ever modified in the hosts file.
- Admin/root privileges are required for hosts file writes and DNS port binding.
- The renderer process runs with `contextIsolation: true` and `nodeIntegration: false`.

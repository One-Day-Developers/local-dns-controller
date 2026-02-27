const esbuild = require("esbuild");
const path    = require("path");
const fs      = require("fs");

// Ensure output directory exists
fs.mkdirSync("dist/renderer", { recursive: true });
fs.mkdirSync("dist/main",     { recursive: true });

// Copy static renderer assets (HTML, CSS)
const staticFiles = [
  ["src/renderer/index.html", "dist/renderer/index.html"],
  ["src/renderer/style.css",  "dist/renderer/style.css"],
];

for (const [src, dest] of staticFiles) {
  fs.copyFileSync(path.resolve(src), path.resolve(dest));
  console.log(`Copied ${src} → ${dest}`);
}

async function main() {
  // ── Bundle preload (Node target, electron is external) ─────────────────────
  // Must be a self-contained CommonJS bundle so Electron sandbox mode doesn't
  // block require() calls to local modules like ../shared/types.
  await esbuild
    .build({
      entryPoints: ["src/main/preload.ts"],
      bundle:      true,
      outfile:     "dist/main/preload.js",
      platform:    "node",
      target:      "node20",
      sourcemap:   true,
      minify:      false,
      external:    ["electron"],   // provided by Electron at runtime
      loader:      { ".ts": "ts" },
    })
    .then(() => console.log("Preload built successfully."))
    .catch((err) => { console.error("Preload build failed:", err); process.exit(1); });

  // ── Bundle renderer ────────────────────────────────────────────────────────
  await esbuild
    .build({
      entryPoints: ["src/renderer/app.ts"],
      bundle:      true,
      outfile:     "dist/renderer/app.js",
      platform:    "browser",
      target:      "chrome114",
      sourcemap:   true,
      minify:      false,
      define: {
        "process.env.NODE_ENV": '"development"',
      },
      loader: { ".ts": "ts" },
    })
    .then(() => console.log("Renderer built successfully."))
    .catch((err) => { console.error("Renderer build failed:", err); process.exit(1); });
}

main();

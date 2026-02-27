import { exec as sudoExec } from "sudo-prompt";
import * as fs from "fs-extra";
import { execSync } from "child_process";

// ─── Elevated Write Utility ───────────────────────────────────────────────────

const APP_NAME = "DevDNS OD2";

/**
 * Returns true if the current process already has administrator / root privileges.
 * On Windows: tries `net session` — succeeds only for admins.
 * On macOS/Linux: checks effective UID === 0.
 */
export function isAdmin(): boolean {
  if (process.platform === "win32") {
    try {
      execSync("net session", { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  }
  return typeof process.getuid === "function" && process.getuid() === 0;
}

/**
 * Copy srcPath → destPath with elevated privileges.
 * If the process is already running as administrator the copy is done directly
 * (no UAC dialog).  Otherwise sudo-prompt is used (one UAC prompt on Windows,
 * sudo password dialog on macOS/Linux).
 */
export function elevatedCopy(srcPath: string, destPath: string): Promise<void> {
  // Already admin — direct copy, no dialog.
  if (isAdmin()) {
    return fs.copyFile(srcPath, destPath);
  }

  // Escape single-quotes inside paths for safe shell interpolation.
  const src  = srcPath.replace(/'/g, "''");
  const dest = destPath.replace(/'/g, "''");

  const cmd =
    process.platform === "win32"
      ? `powershell.exe -NoProfile -NonInteractive -Command "Copy-Item -Path '${src}' -Destination '${dest}' -Force"`
      : `/bin/cp "${src}" "${dest}"`;

  return new Promise((resolve, reject) => {
    sudoExec(cmd, { name: APP_NAME }, (err, _stdout, stderr) => {
      if (err) {
        reject(
          new Error(
            `Elevated copy failed: ${err.message}${stderr ? `\n${stderr}` : ""}`
          )
        );
        return;
      }
      resolve();
    });
  });
}

import { execFile } from "node:child_process";

const SOCKS = process.env.ADB_SOCKS_PROXY || "socks5://localhost:1055";

/**
 * Esegue adb SENZA shell locale (execFile). Attenzione: `adb shell <args>`
 * ricompone gli argomenti in una stringa interpretata dalla shell del telefono,
 * quindi OGNI argomento passato qui deve essere già validato (intero/costante).
 */
export function makeRunAdb({ target }) {
  return function runAdb(args, { binary = false, timeout = 10_000 } = {}) {
    const full = target ? ["-s", target, ...args] : args;
    return new Promise((resolve, reject) => {
      execFile(
        "adb",
        full,
        {
          timeout,
          maxBuffer: 16 * 1024 * 1024,
          encoding: binary ? "buffer" : "utf8",
          env: { ...process.env, ALL_PROXY: SOCKS },
        },
        (err, stdout, stderr) => {
          if (err) return reject(new Error(String(stderr || err.message).slice(0, 300)));
          resolve(binary ? stdout : String(stdout).trim());
        },
      );
    });
  };
}

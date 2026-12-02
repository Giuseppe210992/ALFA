import { createHash, timingSafeEqual } from "node:crypto";

// Nomi pacchetto Android validi: segmenti alfanumerici separati da punti.
const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

// Blocco SEMPRE attivo, anche se l'app finisse per errore nella allowlist.
// Confronto per prefisso sul nome pacchetto (non "contiene"), case-insensitive.
export const HARD_DENY_PREFIXES = [
  "com.android.vending", // Play Store
  "com.android.settings", // Impostazioni
  "com.android.packageinstaller",
  "com.google.android.packageinstaller",
  "com.android.shell",
  "com.whatsapp",
  "com.google.android.apps.walletnfcrel", // Google Wallet
  "com.google.android.apps.nbu.paisa", // Google Pay
  "com.google.android.gms", // Servizi Google
  "com.paypal",
  "it.poste", // Poste / PostePay
  "com.android.phone",
  "com.android.dialer",
  "com.google.android.dialer",
  "com.android.deviceadmin",
];

// Tasti consentiti (nome -> keycode). Niente POWER lungo, niente tasti arbitrari.
export const KEYS = {
  HOME: 3,
  BACK: 4,
  APP_SWITCH: 187,
  MENU: 82,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  WAKEUP: 224,
  SLEEP: 223,
  ENTER: 66,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  DPAD_CENTER: 23,
  TAB: 61,
  DEL: 67,
  PAGE_UP: 92,
  PAGE_DOWN: 93,
};

export function parseAllowlist(raw = "") {
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isValidPackage(name) {
  return typeof name === "string" && name.length <= 200 && PACKAGE_RE.test(name);
}

export function isHardDenied(name) {
  const n = String(name).toLowerCase();
  return HARD_DENY_PREFIXES.some((p) => n === p || n.startsWith(p + "."));
}

/**
 * Restituisce { ok: true } oppure { ok: false, reason }.
 * Allowlist (default-deny): senza ALLOWED_PACKAGES nessuna app è apribile.
 */
export function checkPackage(name, allowlist) {
  if (!isValidPackage(name)) return { ok: false, reason: "Nome pacchetto non valido" };
  if (isHardDenied(name)) return { ok: false, reason: "App bloccata (lista nera permanente)" };
  if (!allowlist.includes(name.toLowerCase()))
    return { ok: false, reason: "App non presente in ALLOWED_PACKAGES" };
  return { ok: true };
}

/** Testo digitabile: solo caratteri innocui per la shell del dispositivo. */
export function sanitizeText(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > 200) return null;
  if (!/^[A-Za-z0-9 .,@_\-]+$/.test(text)) return null;
  return text.replace(/ /g, "%s");
}

/** Target ADB "host:porta" (IP tailnet o nome MagicDNS). */
export function isValidTarget(t) {
  return typeof t === "string" && /^[A-Za-z0-9.\-]{1,100}:\d{1,5}$/.test(t);
}

const sha = (s) => createHash("sha256").update(String(s)).digest();

/** Confronto a tempo costante (nessun leak sulla lunghezza grazie all'hash). */
export function safeEqual(a, b) {
  return timingSafeEqual(sha(a), sha(b));
}

export function extractToken(req) {
  const h = req.get("x-api-key");
  if (h) return h;
  const auth = req.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (m) return m[1];
  return req.params?.token || "";
}

/** Rate limit a finestra scorrevole, in memoria, per IP. */
export function createRateLimiter({ windowMs = 60_000, max = 60 } = {}) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    arr.push(now);
    hits.set(key, arr);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
    return arr.length <= max;
  };
}

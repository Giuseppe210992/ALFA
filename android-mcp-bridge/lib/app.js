import express from "express";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  KEYS, checkPackage, sanitizeText, encodeUnicodeText, summarizeUi, safeEqual, extractToken, createRateLimiter,
} from "./security.js";

const int = (max) => z.number().int().min(0).max(max);
const text = (s) => ({ content: [{ type: "text", text: s }] });
const fail = (s) => ({ content: [{ type: "text", text: s }], isError: true });

export function buildMcpServer({ runAdb, allowlist, enableText, override = [], log }) {
  const server = new McpServer({ name: "android-bridge", version: "2.0.0" });
  const audit = (tool, detail = "") => log(`[audit] tool=${tool} ${detail}`.trim());

  server.registerTool("list_devices", {
    title: "Elenca dispositivi", description: "Mostra i dispositivi ADB collegati.",
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => { audit("list_devices"); return text(await runAdb(["devices"])); });

  server.registerTool("screenshot", {
    title: "Screenshot", description: "Cattura lo schermo del telefono (PNG).",
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    audit("screenshot");
    const png = await runAdb(["exec-out", "screencap", "-p"], { binary: true, timeout: 15_000 });
    return { content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }] };
  });

  server.registerTool("open_app", {
    title: "Apri app", description: "Apre un'app presente nella allowlist (ALLOWED_PACKAGES).",
    inputSchema: { packageName: z.string().max(200) },
  }, async ({ packageName }) => {
    const c = checkPackage(packageName, allowlist, override);
    audit("open_app", `pkg=${packageName} allowed=${c.ok}`);
    if (!c.ok) return fail(c.reason);
    await runAdb(["shell", "monkey", "-p", packageName, "-c", "android.intent.category.LAUNCHER", "1"]);
    return text(`Aperta: ${packageName}`);
  });

  server.registerTool("press_key", {
    title: "Premi tasto", description: `Tasti consentiti: ${Object.keys(KEYS).join(", ")}.`,
    inputSchema: { key: z.enum(Object.keys(KEYS)) },
  }, async ({ key }) => {
    audit("press_key", `key=${key}`);
    await runAdb(["shell", "input", "keyevent", String(KEYS[key])]);
    return text(`Premuto ${key}`);
  });

  server.registerTool("tap", {
    title: "Tocca", description: "Tocco alle coordinate (pixel) indicate.",
    inputSchema: { x: int(10000), y: int(10000) },
  }, async ({ x, y }) => {
    audit("tap", `x=${x} y=${y}`);
    await runAdb(["shell", "input", "tap", String(x), String(y)]);
    return text(`Tap ${x},${y}`);
  });

  server.registerTool("swipe", {
    title: "Scorri", description: "Scorrimento tra due punti.",
    inputSchema: { x1: int(10000), y1: int(10000), x2: int(10000), y2: int(10000), durationMs: z.number().int().min(50).max(3000).default(300) },
  }, async ({ x1, y1, x2, y2, durationMs }) => {
    audit("swipe");
    await runAdb(["shell", "input", "swipe", ...[x1, y1, x2, y2, durationMs].map(String)]);
    return text("Swipe eseguito");
  });

  server.registerTool("list_packages", {
    title: "Elenca pacchetti", description: "Elenca i nomi pacchetto installati (sola lettura), per costruire ALLOWED_PACKAGES. filter = testo da cercare (es. chrome, pulse, bbplan).",
    inputSchema: { filter: z.string().max(60).regex(/^[A-Za-z0-9._]*$/).default(""), thirdPartyOnly: z.boolean().default(false) },
    annotations: { readOnlyHint: true },
  }, async ({ filter, thirdPartyOnly }) => {
    audit("list_packages", `filter=${filter}`);
    const out = await runAdb(["shell", "pm", "list", "packages", ...(thirdPartyOnly ? ["-3"] : []), ...(filter ? [filter] : [])]);
    return text(out.replace(/^package:/gm, "") || "(nessun risultato)");
  });

  server.registerTool("read_screen", {
    title: "Leggi schermo", description: "Elenco compatto degli elementi visibili (testo, tipo, coordinate x,y da usare con tap). Più affidabile dello screenshot per trovare pulsanti e campi. I campi password sono oscurati.",
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    audit("read_screen");
    const xml = await runAdb(["exec-out", "uiautomator", "dump", "/dev/tty"], { timeout: 15_000 });
    return text(JSON.stringify(summarizeUi(xml)));
  });

  server.registerTool("long_press", {
    title: "Tocco prolungato", description: "Pressione lunga alle coordinate indicate.",
    inputSchema: { x: int(10000), y: int(10000), durationMs: z.number().int().min(300).max(3000).default(800) },
  }, async ({ x, y, durationMs }) => {
    audit("long_press");
    await runAdb(["shell", "input", "swipe", ...[x, y, x, y, durationMs].map(String)]);
    return text("Pressione lunga eseguita");
  });

  if (enableText) {
    server.registerTool("type_unicode", {
      title: "Scrivi testo completo", description: "Scrive testo con accenti, emoji e a capo nel campo selezionato (richiede l'app ADBKeyboard attiva sul telefono). Non inviare MAI messaggi ai clienti senza conferma esplicita dell'utente. Mai password.",
      inputSchema: { text: z.string().max(500) },
    }, async ({ text: t }) => {
      const b64 = encodeUnicodeText(t);
      audit("type_unicode", `len=${t.length}`);
      if (!b64) return fail("Testo non consentito");
      await runAdb(["shell", "am", "broadcast", "-a", "ADB_INPUT_B64", "--es", "msg", b64]);
      return text("Testo scritto (non inviato)");
    });
  }

  if (enableText) {
    server.registerTool("type_text", {
      title: "Digita testo", description: "Digita testo semplice (lettere, numeri, spazio . , @ _ -). Mai password.",
      inputSchema: { text: z.string().max(200) },
    }, async ({ text: t }) => {
      const safe = sanitizeText(t);
      audit("type_text", `len=${t.length}`); // il contenuto non viene mai loggato
      if (!safe) return fail("Testo non consentito");
      await runAdb(["shell", "input", "text", safe]);
      return text("Testo digitato");
    });
  }
  return server;
}

export function createApp({ apiKey, runAdb, allowlist = [], enableText = false, override = [], log = console.log, rateMax = 60 }) {
  if (!apiKey || apiKey.length < 24) throw new Error("API_KEY mancante o troppo corta (min 24 caratteri)");
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  const limit = createRateLimiter({ max: rateMax });

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use(express.json({ limit: "16kb" }));

  const handler = async (req, res) => {
    if (!limit(req.ip)) return res.status(429).json({ error: "Troppe richieste" });
    if (!safeEqual(extractToken(req), apiKey)) {
      log(`[auth] rifiutato ip=${req.ip}`);
      return res.status(401).json({ error: "Non autorizzato" });
    }
    const server = buildMcpServer({ runAdb, allowlist, enableText, override, log });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      log(`[errore] ${e.message}`);
      if (!res.headersSent) res.status(500).json({ error: "Errore interno" });
    }
  };
  const notAllowed = (_req, res) => res.status(405).set("Allow", "POST").json({ error: "Usa POST" });

  // Il token può stare nell'header (x-api-key / Bearer) oppure nel percorso,
  // per i connettori Claude che non permettono header personalizzati.
  for (const path of ["/mcp", "/mcp/:token"]) {
    app.post(path, handler);
    app.get(path, notAllowed);
    app.delete(path, notAllowed);
  }
  return app;
}

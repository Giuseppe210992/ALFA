import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../lib/app.js";
import { encodeUnicodeText, summarizeUi, checkPackage, sanitizeText, isValidTarget, parseAllowlist, safeEqual } from "../lib/security.js";

const KEY = "k".repeat(32);
const allow = parseAllowlist("com.android.chrome, com.google.android.youtube");

test("checkPackage: allowlist, hard deny e injection", () => {
  assert.equal(checkPackage("com.android.chrome", allow).ok, true);
  assert.equal(checkPackage("com.example.other", allow).ok, false);
  assert.equal(checkPackage("com.android.vending", ["com.android.vending"]).ok, false);
  assert.equal(checkPackage("com.whatsapp.w4b", ["com.whatsapp.w4b"]).ok, false);
  assert.equal(checkPackage("com.android.chrome; rm -rf /sdcard", allow).ok, false);
  assert.equal(checkPackage("com.android.chrome$(id)", allow).ok, false);
  assert.equal(checkPackage("", allow).ok, false);
});

test("sanitizeText / isValidTarget / safeEqual", () => {
  assert.equal(sanitizeText("ciao mondo"), "ciao%smondo");
  assert.equal(sanitizeText("a; rm -rf /"), null);
  assert.equal(sanitizeText("$(id)"), null);
  assert.equal(isValidTarget("100.64.1.20:5555"), true);
  assert.equal(isValidTarget("1.2.3.4:5555; ls"), false);
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
});

test("createApp rifiuta API_KEY debole", () => {
  assert.throws(() => createApp({ apiKey: "corta", runAdb: async () => "" }));
});

async function withServer(fn) {
  const calls = [];
  const app = createApp({ apiKey: KEY, allowlist: allow, enableText: true, log: () => {}, rateMax: 1000,
    runAdb: async (args) => { calls.push(args); return "ok"; } });
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try { await fn(base, calls); } finally { srv.close(); }
}
const hdr = (extra = {}) => ({ "content-type": "application/json", accept: "application/json, text/event-stream", ...extra });
const rpc = (method, params, id = 1) => JSON.stringify({ jsonrpc: "2.0", id, method, params });

test("auth: senza chiave 401, GET 405, chiave errata 401", async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/mcp`, { method: "POST", headers: hdr(), body: rpc("tools/list", {}) })).status, 401);
    assert.equal((await fetch(`${base}/mcp`, { method: "POST", headers: hdr({ "x-api-key": "x".repeat(32) }), body: rpc("tools/list", {}) })).status, 401);
    assert.equal((await fetch(`${base}/mcp`, { method: "GET", headers: hdr() })).status, 405);
    assert.equal((await fetch(`${base}/health`)).status, 200);
  });
});

test("MCP: tools/list e chiamate (header, Bearer, token nel percorso)", async () => {
  await withServer(async (base, calls) => {
    const list = await fetch(`${base}/mcp`, { method: "POST", headers: hdr({ "x-api-key": KEY }), body: rpc("tools/list", {}) });
    const names = (await list.json()).result.tools.map((t) => t.name);
    for (const n of ["list_devices", "screenshot", "open_app", "list_packages", "press_key", "tap", "swipe", "type_text"]) assert.ok(names.includes(n), n);

    const call = (url, h, name, args) => fetch(url, { method: "POST", headers: hdr(h), body: rpc("tools/call", { name, arguments: args }) }).then((r) => r.json());

    let r = await call(`${base}/mcp`, { authorization: `Bearer ${KEY}` }, "open_app", { packageName: "com.android.chrome" });
    assert.equal(r.result.isError, undefined);
    assert.deepEqual(calls.at(-1), ["shell", "monkey", "-p", "com.android.chrome", "-c", "android.intent.category.LAUNCHER", "1"]);

    const before = calls.length;
    r = await call(`${base}/mcp/${KEY}`, {}, "open_app", { packageName: "com.android.vending" });
    assert.equal(r.result.isError, true);
    r = await call(`${base}/mcp`, { "x-api-key": KEY }, "open_app", { packageName: "com.android.chrome;reboot" });
    assert.equal(r.result.isError, true);
    r = await call(`${base}/mcp`, { "x-api-key": KEY }, "type_text", { text: "x; reboot" });
    assert.equal(r.result.isError, true);
    assert.equal(calls.length, before, "nessun comando adb deve partire per richieste bloccate");

    r = await call(`${base}/mcp`, { "x-api-key": KEY }, "press_key", { key: "POWER" });
    assert.ok(r.error || r.result.isError, "tasto non in elenco rifiutato");
    r = await call(`${base}/mcp`, { "x-api-key": KEY }, "list_packages", { filter: "chrome;reboot" });
    assert.ok(r.error || r.result.isError, "filtro con caratteri speciali rifiutato");
    r = await call(`${base}/mcp`, { "x-api-key": KEY }, "list_packages", { filter: "chrome" });
    assert.deepEqual(calls.at(-1), ["shell", "pm", "list", "packages", "chrome"]);
    r = await call(`${base}/mcp`, { "x-api-key": KEY }, "tap", { x: 10, y: 20 });
    assert.deepEqual(calls.at(-1), ["shell", "input", "tap", "10", "20"]);
  });
});

test("rate limit", async () => {
  const app = createApp({ apiKey: KEY, runAdb: async () => "", log: () => {}, rateMax: 3 });
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}/mcp`;
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await fetch(url, { method: "POST", headers: hdr(), body: "{}" })).status);
  srv.close();
  assert.deepEqual(codes, [401, 401, 401, 429, 429]);
});

test("override esplicito della lista nera + unicode + read_screen", () => {
  assert.equal(checkPackage("com.whatsapp", ["com.whatsapp"], ["com.whatsapp"]).ok, true);
  assert.equal(checkPackage("com.android.vending", ["com.android.vending"], ["com.whatsapp"]).ok, false);
  assert.equal(Buffer.from(encodeUnicodeText("Perché sì 👍\nCiao"), "base64").toString(), "Perché sì 👍\nCiao");
  assert.equal(encodeUnicodeText("a\u0000b"), null);
  const xml = '<node text="Invia" class="android.widget.Button" resource-id="x:id/send" clickable="true" bounds="[0,0][100,50]"/>' +
    '<node text="segreto" class="android.widget.EditText" password="true" clickable="true" bounds="[0,100][100,150]"/>';
  const ui = summarizeUi(xml);
  assert.deepEqual([ui[0].label, ui[0].x, ui[0].y, ui[0].id], ["Invia", 50, 25, "send"]);
  assert.equal(ui[1].label, "");
  assert.equal(ui[1].password, true);
});

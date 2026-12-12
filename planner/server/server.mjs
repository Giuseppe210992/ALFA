// Server del Planner Room&Relax: sincronizzazione, collaboratori, feed iCal e import OTA.
// Nessuna dipendenza esterna: serve Node 20 o superiore.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import tls from 'node:tls';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(HERE, 'data'));
const STATIC_DIR = path.resolve(process.env.STATIC_DIR || path.join(HERE, '..'));
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
const OTA_INTERVAL_MIN = Number(process.env.OTA_INTERVAL_MIN || 15);
const OTA_HOSTS = ['ical.booking.com', 'admin.booking.com', 'www.airbnb.com', 'www.airbnb.it', 'airbnb.com', 'airbnb.it', 'calendar.google.com',
  ...(process.env.OTA_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)];
const MAX_BODY = 5 * 1024 * 1024;
// Posta (opzionale): per Gmail serve una "password per app". Variabili in /etc/planner.env
const SMTP = { host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT || 465), secure: process.env.SMTP_SECURE !== '0',
  user: process.env.SMTP_USER || '', pass: (process.env.SMTP_PASS || '').replace(/\s+/g, ''), from: process.env.MAIL_FROM || process.env.SMTP_USER || '',
  notify: process.env.NOTIFY_TO || process.env.SMTP_USER || '', url: process.env.PUBLIC_URL || '' };

if (ADMIN_TOKEN.length < 24) { console.error('ADMIN_TOKEN mancante o troppo corto (minimo 24 caratteri).'); process.exit(1); }
fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });

/* ---------- archivio su file (scrittura atomica) ---------- */
const F = { audit: path.join(DATA_DIR, 'audit.json'), db: path.join(DATA_DIR, 'db.json'), tokens: path.join(DATA_DIR, 'tokens.json'), cfg: path.join(DATA_DIR, 'config.json'), users: path.join(DATA_DIR, 'users.json') };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, f); };
let store = readJson(F.db, { rev: 0, db: { rooms: [], bookings: [], costs: [], tasks: [], rates: {}, settings: {}, deleted: {}, stamp: {} } });
let tokens = readJson(F.tokens, []);
let users = readJson(F.users, []);
let cfg = readJson(F.cfg, null);
let auditLog = readJson(F.audit, []);
if (!cfg || !cfg.feedKey) { cfg = { feedKey: crypto.randomBytes(24).toString('base64url') }; writeJson(F.cfg, cfg); }
const sha = (s) => crypto.createHash('sha256').update(s).digest();
const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
let otaStatus = { last: null, results: [] };

function backup() {
  const f = path.join(DATA_DIR, 'backups', 'db-' + new Date().toISOString().slice(0, 10) + '.json');
  if (!fs.existsSync(f) && store.rev > 0) fs.copyFileSync(F.db, f);
  const all = fs.readdirSync(path.join(DATA_DIR, 'backups')).sort();
  for (const old of all.slice(0, Math.max(0, all.length - 14))) fs.unlinkSync(path.join(DATA_DIR, 'backups', old));
}
backup(); setInterval(backup, 6 * 3600 * 1000).unref();

/* ---------- autenticazione ---------- */
const fails = new Map();
function limited(ip) { const a = (fails.get(ip) || []).filter((t) => Date.now() - t < 300000); fails.set(ip, a); return a.length >= 10; }
function auth(req) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!tok) return null;
  const hash = sha(tok);
  if (eq(hash, sha(ADMIN_TOKEN))) return { role: 'admin', name: 'Titolare' };
  const t = tokens.find((x) => eq(Buffer.from(x.hash, 'hex'), hash));
  if (!t) return null;
  if (t.userId) { // sessione di un utente accreditato: vale solo finché l'utente è attivo
    const u = users.find((x) => x.id === t.userId);
    if (!u || u.status !== 'active' || (t.exp && Date.now() > t.exp)) return null;
    return { role: u.role, name: u.name, id: t.id, userId: u.id, email: u.email };
  }
  return { role: t.role, name: t.name, id: t.id };
}

/* ---------- invio email (client SMTP minimo, nessuna dipendenza) ---------- */
const clean = (v) => String(v).replace(/[\r\n]+/g, ' ').trim();
function sendMail(to, subject, text) {
  if (!SMTP.user || !SMTP.pass || !to) return Promise.resolve(false);
  return new Promise((resolve) => {
    const sock = SMTP.secure ? tls.connect({ host: SMTP.host, port: SMTP.port, servername: SMTP.host }) : net.connect({ host: SMTP.host, port: SMTP.port });
    let buf = '', step = 0, done = false, wait = null;
    const finish = (okk, why) => { if (done) return; done = true; clearTimeout(timer); try { sock.destroy(); } catch { /* chiuso */ } if (!okk) console.error('invio email fallito:', why); resolve(okk); };
    const timer = setTimeout(() => finish(false, 'timeout'), 20000);
    const msg = ['From: Planner Room&Relax <' + clean(SMTP.from) + '>', 'To: ' + clean(to), 'Subject: =?UTF-8?B?' + Buffer.from(clean(subject)).toString('base64') + '?=', 'Date: ' + new Date().toUTCString(),
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(String(text)).toString('base64').replace(/(.{76})/g, '$1\r\n')].join('\r\n');
    const plan = [ // [cosa mandare, codice atteso]
      [null, '220'], ['EHLO planner', '250'], ['AUTH PLAIN ' + Buffer.from('\0' + SMTP.user + '\0' + SMTP.pass).toString('base64'), '235'],
      ['MAIL FROM:<' + clean(SMTP.from) + '>', '250'], ['RCPT TO:<' + clean(to) + '>', '250'], ['DATA', '354'], [msg + '\r\n.', '250'], ['QUIT', '221']];
    sock.setEncoding('utf8'); sock.on('error', (e) => finish(false, e.message));
    sock.on('data', (d) => {
      buf += d; const lines = buf.split('\r\n'); if (!/\r\n$/.test(buf)) return; buf = ''; const last = lines.filter(Boolean).pop() || '';
      if (/^\d{3}-/.test(last)) { buf = lines.join('\r\n'); return; } // risposta su più righe, attendo la fine
      if (!last.startsWith(plan[step][1])) return finish(false, 'risposta inattesa al passo ' + step + ': ' + last.slice(0, 60));
      step++; if (step >= plan.length) return finish(true);
      sock.write(plan[step][0] + '\r\n');
    });
  });
}
const appUrl = () => SMTP.url || '';

/* ---------- utenti: password con scrypt, richieste di accredito, sessioni ---------- */
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
const SESSION_MS = 30 * 24 * 3600 * 1000;
const saveUsers = () => writeJson(F.users, users);
function newSession(u) {
  const token = crypto.randomBytes(24).toString('base64url');
  tokens.push({ id: crypto.randomUUID(), name: u.name, role: u.role, userId: u.id, hash: sha(token).toString('hex'), created: new Date().toISOString(), exp: Date.now() + SESSION_MS });
  tokens = tokens.filter((t) => !t.exp || t.exp > Date.now()); writeJson(F.tokens, tokens); return token;
}
const dropSessions = (userId) => { tokens = tokens.filter((t) => t.userId !== userId); writeJson(F.tokens, tokens); };
const pubUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, created: u.created });
// vista ridotta per chi fa le pulizie: niente contatti, prezzi, costi, finanze
function redactDb(db) {
  return { rooms: db.rooms, rates: {}, settings: {}, costs: [], deleted: {}, stamp: {}, tasks: db.tasks || [],
    bookings: db.bookings.filter((b) => b.status !== 'annullata').map((b) => ({ id: b.id, roomId: b.roomId, from: b.from, to: b.to, status: b.status, ckIn: b.ckIn, ckOut: b.ckOut, nome: b.nome, cognome: '', guest: (b.nome || b.guest || '').split(' ')[0],
      pax: b.pax, kids: b.kids, bf: b.bf, bed: b.bed, color: b.color, notes: '', extras: [], costs: [] })) };
}

/* ---------- iCal ---------- */
const d8 = (v) => { const m = /(\d{4})(\d{2})(\d{2})/.exec(v || ''); return m ? m[1] + '-' + m[2] + '-' + m[3] : null; };
function parseIcs(text) {
  const out = []; let ev = null;
  for (const ln of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (ln.startsWith('BEGIN:VEVENT')) ev = {};
    else if (ln.startsWith('END:VEVENT')) { if (ev && ev.from && ev.to && ev.to > ev.from) out.push(ev); ev = null; }
    else if (ev) { const i = ln.indexOf(':'); if (i < 0) continue; const k = ln.slice(0, i).split(';')[0].toUpperCase(), v = ln.slice(i + 1);
      if (k === 'DTSTART') ev.from = d8(v); else if (k === 'DTEND') ev.to = d8(v); else if (k === 'SUMMARY') ev.summary = v.replace(/\\,/g, ',').trim(); else if (k === 'UID') ev.uid = v.trim(); }
  }
  return out;
}
const icsEsc = (s) => String(s).replace(/([,;\\])/g, '\\$1');
function icalFor(roomId) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const ev = store.db.bookings.filter((b) => b.roomId === roomId && b.status !== 'annullata' && !b.otaFeed).map((b) => ['BEGIN:VEVENT', 'UID:' + b.id + '@planner-roomandrelax', 'DTSTAMP:' + stamp,
    'DTSTART;VALUE=DATE:' + b.from.replaceAll('-', ''), 'DTEND;VALUE=DATE:' + b.to.replaceAll('-', ''), 'SUMMARY:' + icsEsc('Prenotato'), 'END:VEVENT'].join('\r\n'));
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Planner Room&Relax//IT', ...ev, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}
const overlaps = (a, b) => a.from < b.to && b.from < a.to;
const hostAllowed = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && OTA_HOSTS.includes(x.hostname.toLowerCase()); } catch { return false; } };

async function syncFeed(feed) {
  const res = { roomId: feed.roomId, ok: false, added: 0, removed: 0, updated: 0, conflicts: 0, error: null };
  try {
    if (!hostAllowed(feed.url)) throw new Error('indirizzo non consentito (solo https verso Booking/Airbnb)');
    const r = await fetch(feed.url, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'planner-roomandrelax/1' } });
    if (r.status !== 200) throw new Error('risposta ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > 2 * 1024 * 1024) throw new Error('file troppo grande');
    const events = parseIcs(buf.toString('utf8')), db = store.db, seen = new Set(), now = Date.now();
    for (const ev of events) {
      const uid = ev.uid || ev.from + '_' + ev.to; seen.add(uid);
      const cur = db.bookings.find((b) => b.otaFeed === feed.url && b.uid === uid);
      if (cur) { if (cur.from !== ev.from || cur.to !== ev.to) { cur.from = ev.from; cur.to = ev.to; cur.updatedAt = now; res.updated++; } continue; }
      const rec = { id: crypto.randomUUID(), roomId: feed.roomId, from: ev.from, to: ev.to, status: 'prenotata', ckIn: '12:00', ckOut: '10:00', nome: (ev.summary || 'Prenotazione OTA').slice(0, 80), cognome: '', guest: (ev.summary || 'Prenotazione OTA').slice(0, 80),
        phone: '', email: '', pax: 1, kids: 0, total: 0, roomPrice: 0, deposit: 0, paid: false, source: feed.source || 'Booking', color: 1, notes: 'Importata da calendario ' + (feed.source || 'OTA'), uid, otaFeed: feed.url, updatedAt: now };
      if (db.bookings.some((b) => b.roomId === feed.roomId && b.status !== 'annullata' && overlaps(b, rec))) { res.conflicts++; continue; }
      db.bookings.push(rec); res.added++;
    }
    const gone = db.bookings.filter((b) => b.otaFeed === feed.url && !seen.has(b.uid));
    for (const g of gone) { db.bookings = db.bookings.filter((b) => b.id !== g.id); (db.deleted = db.deleted || {})[g.id] = now; res.removed++; }
    res.ok = true;
  } catch (e) { res.error = String(e.message || e); }
  return res;
}
let otaBusy = false;
async function syncAllOta() {
  if (otaBusy) return otaStatus; otaBusy = true;
  try {
    const feeds = (store.db.settings && store.db.settings.otaFeeds) || [], results = [];
    for (const f of feeds) if (f && f.url && f.roomId) results.push(await syncFeed(f));
    if (results.some((r) => r.added || r.removed || r.updated)) { store.rev++; writeJson(F.db, store); }
    otaStatus = { last: new Date().toISOString(), results };
  } finally { otaBusy = false; }
  return otaStatus;
}
if (OTA_INTERVAL_MIN > 0) setInterval(() => syncAllOta().catch(() => {}), OTA_INTERVAL_MIN * 60000).unref();


/* ---------- registro operazioni ---------- */
function audit(who, action, detail) {
  auditLog.push({ at: new Date().toISOString(), by: who.name + (who.role.startsWith('agent') ? ' (agente)' : ''), action, detail: String(detail).slice(0, 300) });
  if (auditLog.length > 1000) auditLog = auditLog.slice(-1000);
  writeJson(F.audit, auditLog);
}
const commit = () => { store.rev++; writeJson(F.db, store); backup(); };

/* ---------- MCP: strumenti per agenti (Streamable HTTP, JSON-RPC 2.0) ---------- */
const BASE_RATES = { 1: 40, 2: 40, 3: 40, 4: 50, 5: 55, 6: 65, 7: 80, 8: 100, 9: 65, 10: 50, 11: 40, 12: 40 };
const isDate = (s) => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
const addDaysS = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nightsS = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const liveB = () => store.db.bookings.filter((b) => b.status !== 'annullata');
const roomOf = (id) => store.db.rooms.find((r) => r.id === id);
function priceFor(roomId, from, to) {
  let t = 0; for (let d = from; d < to; d = addDaysS(d, 1)) { const v = (store.db.rates || {})[roomId + ':' + Number(d.slice(5, 7))]; t += typeof v === 'number' && v >= 0 ? v : BASE_RATES[Number(d.slice(5, 7))]; }
  return t;
}
const pub = (b) => ({ id: b.id, room: roomOf(b.roomId)?.name || b.roomId, roomId: b.roomId, from: b.from, to: b.to, nights: nightsS(b.from, b.to), status: b.status || 'prenotata', guest: b.guest, phone: b.phone || '', email: b.email || '', pax: b.pax, total: b.total || 0, deposit: b.deposit || 0, paid: !!b.paid, toCollect: b.paid ? 0 : Math.max(0, (b.total || 0) - (b.deposit || 0)), source: b.source, notes: b.notes || '', ota: !!b.otaFeed });
const D = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Data AAAA-MM-GG' };
const TOOLS = [
  { name: 'list_rooms', description: 'Elenca le camere con id e struttura.', write: false, schema: { type: 'object', properties: {} }, run: () => store.db.rooms.map((r) => ({ id: r.id, name: r.name, property: r.prop })) },
  { name: 'check_availability', description: 'Per un periodo (check-in incluso, check-out escluso) dice quali camere sono libere e il prezzo indicativo dalle tariffe mensili.', write: false,
    schema: { type: 'object', properties: { from: D, to: D, guests: { type: 'integer', minimum: 1 } }, required: ['from', 'to'] },
    run: ({ from, to }) => { if (!isDate(from) || !isDate(to) || to <= from) throw new Error('Date non valide: il check-out deve seguire il check-in.');
      return { nights: nightsS(from, to), rooms: store.db.rooms.map((r) => { const clash = liveB().find((b) => b.roomId === r.id && b.from < to && from < b.to); return { id: r.id, name: r.name, free: !clash, busyUntil: clash ? clash.to : null, price: priceFor(r.id, from, to) }; }) }; } },
  { name: 'list_bookings', description: 'Elenca prenotazioni, per periodo (sovrapposto), testo (ospite/telefono/note) e stato. Contiene dati personali degli ospiti.', write: false,
    schema: { type: 'object', properties: { from: D, to: D, query: { type: 'string' }, status: { enum: ['prenotata', 'riserva', 'annullata'] }, limit: { type: 'integer', minimum: 1, maximum: 200 } } },
    run: ({ from, to, query, status, limit }) => { if ((from && !isDate(from)) || (to && !isDate(to))) throw new Error('Date non valide.'); const q = (query || '').toLowerCase(); let l = store.db.bookings.filter((b) => (!status || (b.status || 'prenotata') === status) && (!from || b.to > from) && (!to || b.from < to) && (!q || ((b.guest || '') + ' ' + (b.phone || '') + ' ' + (b.notes || '')).toLowerCase().includes(q)));
      l = l.sort((a, b) => a.from.localeCompare(b.from)); return { total: l.length, bookings: l.slice(0, limit || 50).map(pub) }; } },
  { name: 'get_today', description: 'Arrivi, partenze, ospiti in casa, saldi da incassare e attività di un giorno (default oggi).', write: false,
    schema: { type: 'object', properties: { date: D } },
    run: ({ date }) => { const t = date || new Date().toISOString().slice(0, 10); if (!isDate(t)) throw new Error('Data non valida.'); const l = liveB();
      return { date: t, arrivals: l.filter((b) => b.from === t).map(pub), departures: l.filter((b) => b.to === t).map(pub), inHouse: l.filter((b) => b.from < t && b.to > t).map(pub),
        toCollect: l.filter((b) => b.to >= t && b.to <= addDaysS(t, 1) && !b.paid && (b.total || 0) > (b.deposit || 0)).map(pub), tasks: (store.db.tasks || []).filter((x) => x.date === t).map((x) => ({ id: x.id, text: x.text, done: !!x.done })) }; } },
  { name: 'finance_summary', description: 'Ricavi (ripartiti per notti del mese), costi, utile, notti occupate e occupazione di un mese.', write: false,
    schema: { type: 'object', properties: { month: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: 'Mese AAAA-MM' } }, required: ['month'] },
    run: ({ month }) => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new Error('Mese non valido.'); const m0 = month + '-01', d = new Date(m0 + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); const m1 = d.toISOString().slice(0, 10);
      let rev = 0, nts = 0; for (const b of liveB()) { const a = b.from > m0 ? b.from : m0, z = b.to < m1 ? b.to : m1; if (z > a) { const k = nightsS(a, z); nts += k; rev += (b.total || 0) * k / nightsS(b.from, b.to); } }
      const costs = (store.db.costs || []).filter((c) => c.date >= m0 && c.date < m1).reduce((s, c) => s + c.amount, 0) + liveB().filter((b) => b.from >= m0 && b.from < m1).reduce((s, b) => s + (b.costs || []).reduce((x, c) => x + (Number(c.amount) || 0), 0), 0);
      const days = nightsS(m0, m1), rn = Math.max(1, store.db.rooms.length); return { month, revenue: Math.round(rev * 100) / 100, costs: Math.round(costs * 100) / 100, net: Math.round((rev - costs) * 100) / 100, nightsBooked: nts, occupancyPercent: Math.round(nts / (days * rn) * 1000) / 10 }; } },
  { name: 'create_booking', description: 'Crea una prenotazione. Rifiuta date già occupate nella stessa camera. Se manca il totale usa le tariffe mensili.', write: true,
    schema: { type: 'object', properties: { roomId: { type: 'string' }, from: D, to: D, nome: { type: 'string' }, cognome: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, pax: { type: 'integer', minimum: 1 }, total: { type: 'number', minimum: 0 }, deposit: { type: 'number', minimum: 0 }, notes: { type: 'string' }, status: { enum: ['prenotata', 'riserva'] }, source: { enum: ['Diretto', 'Booking', 'Airbnb', 'Altro'] } }, required: ['roomId', 'from', 'to', 'nome'] },
    run: (a, who) => { if (!roomOf(a.roomId)) throw new Error('Camera inesistente: usa list_rooms.'); if (!isDate(a.from) || !isDate(a.to) || a.to <= a.from) throw new Error('Date non valide.');
      const clash = liveB().find((b) => b.roomId === a.roomId && b.from < a.to && a.from < b.to); if (clash) throw new Error('Date già occupate da ' + clash.guest + ' (' + clash.from + ' → ' + clash.to + ').');
      const total = a.total != null ? a.total : priceFor(a.roomId, a.from, a.to); if ((a.deposit || 0) > total && total > 0) throw new Error('L\'acconto supera il totale.');
      const nome = String(a.nome || '').trim().slice(0, 60), cognome = String(a.cognome || '').trim().slice(0, 60); if (!nome) throw new Error('Serve il nome.');
      const rec = { id: crypto.randomUUID(), roomId: a.roomId, from: a.from, to: a.to, status: a.status || 'prenotata', ckIn: '12:00', ckOut: '10:00', nome, cognome, guest: (nome + ' ' + cognome).trim(), phone: String(a.phone || '').slice(0, 40), email: String(a.email || '').slice(0, 120),
        pax: a.pax || 2, kids: 0, bf: false, bed: false, roomPrice: total, extras: [], total, deposit: a.deposit || 0, paid: false, source: a.source || 'Diretto', color: 0, notes: String(a.notes || '').slice(0, 500), costs: [], updatedAt: Date.now() };
      store.db.bookings.push(rec); commit(); audit(who, 'crea prenotazione', rec.guest + ' ' + rec.from + '→' + rec.to + ' ' + roomOf(rec.roomId).name); return pub(rec); } },
  { name: 'update_booking', description: 'Modifica campi di una prenotazione (contatti, ospiti, importi, note, saldo incassato, stato). Le date delle prenotazioni da OTA non si possono variare.', write: true,
    schema: { type: 'object', properties: { id: { type: 'string' }, from: D, to: D, phone: { type: 'string' }, email: { type: 'string' }, pax: { type: 'integer', minimum: 1 }, total: { type: 'number', minimum: 0 }, deposit: { type: 'number', minimum: 0 }, paid: { type: 'boolean' }, notes: { type: 'string' }, status: { enum: ['prenotata', 'riserva'] } }, required: ['id'] },
    run: (a, who) => { const b = store.db.bookings.find((x) => x.id === a.id); if (!b) throw new Error('Prenotazione non trovata.');
      if ((a.from || a.to) && b.otaFeed) throw new Error('Le date delle prenotazioni OTA non possono essere variate.');
      const n = { ...b, ...Object.fromEntries(['from', 'to', 'phone', 'email', 'pax', 'total', 'deposit', 'paid', 'notes', 'status'].filter((k) => a[k] !== undefined).map((k) => [k, a[k]])) };
      if ((a.from || a.to) && (!isDate(n.from) || !isDate(n.to) || n.to <= n.from)) throw new Error('Date non valide.');
      if (a.total !== undefined) n.roomPrice = a.total;
      const clash = n.status !== 'annullata' && liveB().find((x) => x.id !== b.id && x.roomId === b.roomId && x.from < n.to && n.from < x.to); if (clash) throw new Error('Date già occupate da ' + clash.guest + '.');
      if ((n.deposit || 0) > (n.total || 0) && n.total > 0) throw new Error('L\'acconto supera il totale.');
      Object.assign(b, n, { updatedAt: Date.now() }); commit(); audit(who, 'modifica prenotazione', b.guest + ' ' + Object.keys(a).filter((k) => k !== 'id').join(',')); return pub(b); } },
  { name: 'cancel_booking', description: 'Annulla una prenotazione (resta in archivio con stato "annullata", non viene cancellata).', write: true,
    schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: ({ id }, who) => { const b = store.db.bookings.find((x) => x.id === id); if (!b) throw new Error('Prenotazione non trovata.'); b.status = 'annullata'; b.updatedAt = Date.now(); commit(); audit(who, 'annulla prenotazione', b.guest + ' ' + b.from + '→' + b.to); return pub(b); } },
  { name: 'add_task', description: 'Aggiunge un\'attività al giorno indicato (es. cambio lenzuola).', write: true,
    schema: { type: 'object', properties: { date: D, text: { type: 'string', maxLength: 200 } }, required: ['date', 'text'] },
    run: (a, who) => { if (!isDate(a.date) || !String(a.text || '').trim()) throw new Error('Dati non validi.'); const t = { id: crypto.randomUUID(), date: a.date, text: String(a.text).trim().slice(0, 200), done: false, updatedAt: Date.now() }; (store.db.tasks = store.db.tasks || []).push(t); commit(); audit(who, 'aggiungi attività', t.text); return t; } },
  { name: 'add_cost', description: 'Registra un costo (es. lavanderia) in una data.', write: true,
    schema: { type: 'object', properties: { date: D, amount: { type: 'number', exclusiveMinimum: 0 }, desc: { type: 'string', maxLength: 120 } }, required: ['date', 'amount', 'desc'] },
    run: (a, who) => { if (!isDate(a.date) || !(a.amount > 0) || !String(a.desc || '').trim()) throw new Error('Dati non validi.'); const c = { id: crypto.randomUUID(), date: a.date, amount: a.amount, desc: String(a.desc).trim().slice(0, 120), updatedAt: Date.now() }; (store.db.costs = store.db.costs || []).push(c); commit(); audit(who, 'aggiungi costo', c.desc + ' ' + c.amount); return c; } },
  { name: 'sync_ota', description: 'Importa subito i calendari Booking/Airbnb configurati.', write: true, schema: { type: 'object', properties: {} }, run: async (_a, who) => { const r = await syncAllOta(); audit(who, 'sync OTA', JSON.stringify(r.results.map((x) => x.ok ? x.added + '+' + x.removed + '-' : 'errore'))); return r; } },
  { name: 'recent_changes', description: 'Ultime operazioni registrate (chi ha fatto cosa).', write: false, schema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } } }, run: ({ limit }) => auditLog.slice(-(limit || 20)).reverse() },
];
const MCP_INSTRUCTIONS = 'Planner di Room&Relax: camere, prenotazioni, attività e conti. Date in formato AAAA-MM-GG; il check-out è escluso (una notte = check-in 10, check-out 11). Prima di creare una prenotazione usa check_availability. Le prenotazioni non si cancellano: si annullano. I dati degli ospiti sono personali: non riportarli fuori dal contesto della richiesta.';
async function mcpHandle(msg, who) {
  const { id, method, params } = msg || {};
  const ok = (result) => ({ jsonrpc: '2.0', id, result }), err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (typeof method !== 'string') return err(-32600, 'Richiesta non valida');
  if (id === undefined) return null; // notifica
  if (method === 'initialize') return ok({ protocolVersion: (params && params.protocolVersion) || '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'planner-roomandrelax', version: '1.0.0' }, instructions: MCP_INSTRUCTIONS });
  if (method === 'ping') return ok({});
  const readOnlyRole = who.role === 'agent-ro';
  if (method === 'tools/list') return ok({ tools: TOOLS.filter((t) => !(readOnlyRole && t.write)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema, annotations: { readOnlyHint: !t.write, destructiveHint: false, idempotentHint: !t.write, openWorldHint: t.name === 'sync_ota' } })) });
  if (method === 'tools/call') {
    const t = TOOLS.find((x) => x.name === (params && params.name));
    if (!t) return err(-32602, 'Strumento sconosciuto');
    if (t.write && readOnlyRole) return ok({ isError: true, content: [{ type: 'text', text: 'Questo token è di sola lettura.' }] });
    try { const r = await t.run((params && params.arguments) || {}, who); return ok({ content: [{ type: 'text', text: JSON.stringify(r) }] }); }
    catch (e) { return ok({ isError: true, content: [{ type: 'text', text: String(e.message || e) }] }); }
  }
  return err(-32601, 'Metodo non supportato');
}

/* ---------- HTTP ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const STATIC_OK = new Set(['/', '/index.html', '/manifest.webmanifest', '/sw.js', '/icon-512.png', '/icon-192.png']);
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...SEC, ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(Object.assign(new Error('troppo grande'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); req.on('error', reject);
  });
}
const validDb = (d) => d && typeof d === 'object' && Array.isArray(d.rooms) && Array.isArray(d.bookings) && Array.isArray(d.costs || []) && Array.isArray(d.tasks || []);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'), p = url.pathname, ip = req.socket.remoteAddress || '';
    const fwd = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || ip;
    if (p === '/healthz') return send(res, 200, { ok: true });
    const m = /^\/ical\/([\w-]+)\/([\w-]+)\.ics$/.exec(p);
    if (m) {
      if (limited('ical:' + fwd)) return send(res, 429, 'Troppi tentativi', 'text/plain');
      if (!eq(sha(m[1]), sha(cfg.feedKey))) { fails.get('ical:' + fwd) ? fails.get('ical:' + fwd).push(Date.now()) : fails.set('ical:' + fwd, [Date.now()]); return send(res, 404, 'Non trovato', 'text/plain'); }
      return send(res, 200, icalFor(m[2]), 'text/calendar; charset=utf-8');
    }
    if (p === '/mcp') {
      if (limited(fwd)) return send(res, 429, { error: 'Troppi tentativi.' });
      const who = auth(req);
      if (!who) { (fails.get(fwd) || fails.set(fwd, []).get(fwd)).push(Date.now()); return send(res, 401, { error: 'Token non valido.' }, undefined, { 'www-authenticate': 'Bearer realm="planner"' }); }
      if (who.role === 'staff') return send(res, 403, { error: 'Non consentito.' });
      if (req.method !== 'POST') return send(res, 405, { error: 'Usa POST.' }, undefined, { allow: 'POST' });
      let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON non valido' } }); }
      if (Array.isArray(body)) { const out = (await Promise.all(body.map((m) => mcpHandle(m, who)))).filter(Boolean); return out.length ? send(res, 200, out) : send(res, 202, ''); }
      const out = await mcpHandle(body, who); return out ? send(res, 200, out) : send(res, 202, '');
    }
    if (p === '/api/register' && req.method === 'POST') {
      const key = 'reg:' + fwd; if (limited(key)) return send(res, 429, { error: 'Troppi tentativi, riprova tra qualche minuto.' });
      (fails.get(key) || fails.set(key, []).get(key)).push(Date.now());
      let b; try { b = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Richiesta non valida.' }); }
      const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 60), pw = String(b.password || '');
      if (!EMAIL_RE.test(email) || email.length > 200) return send(res, 400, { error: 'Email non valida.' });
      if (name.length < 2) return send(res, 400, { error: 'Scrivi nome e cognome.' });
      if (pw.length < 10 || pw.length > 200) return send(res, 400, { error: 'La password deve avere almeno 10 caratteri.' });
      if (users.filter((u) => u.status === 'pending').length >= 50) return send(res, 429, { error: 'Troppe richieste in attesa, riprova più tardi.' });
      if (!users.some((u) => u.email === email)) {
        const salt = crypto.randomBytes(16);
        users.push({ id: crypto.randomUUID(), email, name, role: 'staff', status: 'pending', salt: salt.toString('hex'), hash: hashPw(pw, salt).toString('hex'), created: new Date().toISOString() }); saveUsers();
        audit({ name: 'Sistema', role: 'sys' }, 'richiesta di accesso', name + ' <' + email + '>');
        sendMail(SMTP.notify, 'Nuova richiesta di accesso al Planner', 'Richiesta di accesso da:\n' + name + ' <' + email + '>\n\nApprovala o rifiutala da Menu → Collaboratori e agenti' + (appUrl() ? '\n' + appUrl() : '') + '\n').catch(() => {});
      }
      return send(res, 202, { ok: true, message: 'Richiesta inviata. Riceverai l\'accesso quando il titolare l\'avrà approvata.' }); // stessa risposta anche se l'email esiste già
    }
    if (p === '/api/login' && req.method === 'POST') {
      const key = 'login:' + fwd; if (limited(key)) return send(res, 429, { error: 'Troppi tentativi, riprova tra qualche minuto.' });
      let b; try { b = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Richiesta non valida.' }); }
      const email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '').slice(0, 200);
      const u = users.find((x) => x.email === email), salt = Buffer.from(u ? u.salt : '00'.repeat(16), 'hex');
      const h = hashPw(pw, salt), good = !!u && eq(h, Buffer.from(u.hash, 'hex'));
      if (!good) { (fails.get(key) || fails.set(key, []).get(key)).push(Date.now()); return send(res, 401, { error: 'Email o password errate.' }); }
      if (u.status === 'pending') return send(res, 403, { error: 'Richiesta in attesa di approvazione.', status: 'pending' });
      if (u.status !== 'active') return send(res, 403, { error: 'Accesso disattivato.', status: u.status });
      audit({ name: u.name, role: u.role }, 'accesso', u.email);
      return send(res, 200, { token: newSession(u), name: u.name, role: u.role });
    }
    if (p.startsWith('/api/')) {
      if (limited(fwd)) return send(res, 429, { error: 'Troppi tentativi, riprova tra qualche minuto.' });
      const who = auth(req);
      if (!who) { (fails.get(fwd) || fails.set(fwd, []).get(fwd)).push(Date.now()); return send(res, 401, { error: 'Token non valido.' }); }
      if (p === '/api/me' && req.method === 'GET') return send(res, 200, { name: who.name, role: who.role, email: who.email || '', pendingUsers: who.role === 'admin' ? users.filter((u) => u.status === 'pending').length : 0 });
      if (p === '/api/logout' && req.method === 'POST') { tokens = tokens.filter((t) => t.id !== who.id); writeJson(F.tokens, tokens); return send(res, 200, { ok: true }); }
      if (who.role === 'staff') { // personale: sola consultazione ridotta + spunta attività
        if (p === '/api/db' && req.method === 'GET') return send(res, 200, { rev: store.rev, db: redactDb(store.db) });
        if (p === '/api/task-done' && req.method === 'POST') {
          let b; try { b = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Richiesta non valida.' }); }
          const t = (store.db.tasks || []).find((x) => x.id === b.id); if (!t) return send(res, 404, { error: 'Attività non trovata.' });
          t.done = !!b.done; t.updatedAt = Date.now(); commit(); audit(who, t.done ? 'attività fatta' : 'attività riaperta', t.text); return send(res, 200, { ok: true });
        }
        return send(res, 403, { error: 'Non consentito.' });
      }
      if (who.role.startsWith('agent')) return send(res, 403, { error: 'I token agente funzionano solo su /mcp.' });
      if (p === '/api/audit' && req.method === 'GET') return send(res, 200, auditLog.slice(-100).reverse());
      if (p === '/api/db' && req.method === 'GET') return send(res, 200, { rev: store.rev, db: store.db });
      if (p === '/api/db' && req.method === 'PUT') {
        let body; try { body = JSON.parse(await readBody(req)); } catch (e) { return send(res, e.code === 413 ? 413 : 400, { error: 'Richiesta non valida.' }); }
        if (!validDb(body.db)) return send(res, 400, { error: 'Dati non validi.' });
        if (body.baseRev !== store.rev) return send(res, 409, { rev: store.rev, db: store.db });
        store = { rev: store.rev + 1, db: body.db }; writeJson(F.db, store); backup();
        return send(res, 200, { rev: store.rev });
      }
      if (p === '/api/feed' && req.method === 'GET') {
        const origin = (req.headers['x-forwarded-proto'] || 'http') + '://' + (req.headers['x-forwarded-host'] || req.headers.host);
        return send(res, 200, { feeds: store.db.rooms.map((r) => ({ roomId: r.id, name: r.name, url: origin + '/ical/' + cfg.feedKey + '/' + r.id + '.ics' })), ota: otaStatus });
      }
      if (p === '/api/ota/sync' && req.method === 'POST') return send(res, 200, await syncAllOta());
      if (p.startsWith('/api/users')) {
        if (who.role !== 'admin') return send(res, 403, { error: 'Solo il titolare può gestire gli utenti.' });
        if (req.method === 'GET' && p === '/api/users') return send(res, 200, users.map(pubUser));
        if (req.method === 'POST' && p === '/api/users') { // il titolare crea direttamente un utente attivo (anche un altro titolare)
          let b; try { b = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Richiesta non valida.' }); }
          const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 60), pw = String(b.password || ''), role = ['admin', 'editor', 'staff'].includes(b.role) ? b.role : 'staff';
          if (!EMAIL_RE.test(email) || name.length < 2 || pw.length < 10 || pw.length > 200) return send(res, 400, { error: 'Controlla email, nome e password (minimo 10 caratteri).' });
          if (users.some((u) => u.email === email)) return send(res, 409, { error: 'Esiste già un utente con questa email.' });
          const salt = crypto.randomBytes(16), u = { id: crypto.randomUUID(), email, name, role, status: 'active', salt: salt.toString('hex'), hash: hashPw(pw, salt).toString('hex'), created: new Date().toISOString() };
          users.push(u); saveUsers(); audit(who, 'crea utente ' + role, email); return send(res, 201, pubUser(u));
        }
        const um = /^\/api\/users\/([\w-]+)$/.exec(p), u = um && users.find((x) => x.id === um[1]);
        if (!u) return send(res, 404, { error: 'Utente non trovato.' });
        if (req.method === 'DELETE') { dropSessions(u.id); users = users.filter((x) => x.id !== u.id); saveUsers(); audit(who, 'elimina utente', u.email); return send(res, 200, { ok: true }); }
        if (req.method === 'POST') {
          let b; try { b = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Richiesta non valida.' }); }
          if (b.action === 'approve') { u.status = 'active'; if (['editor', 'staff'].includes(b.role)) u.role = b.role;
            sendMail(u.email, 'Accesso al Planner approvato', 'Ciao ' + u.name + ',\nla tua richiesta di accesso è stata approvata. Puoi entrare con la tua email e la password che hai scelto.' + (appUrl() ? '\n' + appUrl() : '') + '\n').catch(() => {}); }
          else if (b.action === 'disable') { u.status = 'disabled'; dropSessions(u.id); }
          else if (b.action === 'enable') u.status = 'active';
          else if (b.action === 'role' && ['editor', 'staff'].includes(b.role)) { u.role = b.role; dropSessions(u.id); }
          else if (b.action === 'password') { const pw = String(b.password || ''); if (pw.length < 10) return send(res, 400, { error: 'Minimo 10 caratteri.' }); const salt = crypto.randomBytes(16); u.salt = salt.toString('hex'); u.hash = hashPw(pw, salt).toString('hex'); dropSessions(u.id); }
          else if (b.action === 'logout') dropSessions(u.id);
          else return send(res, 400, { error: 'Azione non valida.' });
          saveUsers(); audit(who, 'utente: ' + b.action, u.email + (b.role ? ' → ' + b.role : '')); return send(res, 200, pubUser(u));
        }
        return send(res, 405, { error: 'Metodo non consentito.' });
      }
      if (p.startsWith('/api/tokens')) {
        if (who.role !== 'admin') return send(res, 403, { error: 'Solo il titolare può gestire i collaboratori.' });
        if (req.method === 'GET' && p === '/api/tokens') return send(res, 200, tokens.filter((t) => !t.userId).map(({ id, name, role, created }) => ({ id, name, role, created })));
        if (req.method === 'POST' && p === '/api/tokens') {
          let body; try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Richiesta non valida.' }); }
          const name = String(body.name || '').trim().slice(0, 40); if (!name) return send(res, 400, { error: 'Serve un nome.' });
          const token = crypto.randomBytes(24).toString('base64url');
          const role = ['editor', 'agent', 'agent-ro'].includes(body.role) ? body.role : 'editor';
          tokens.push({ id: crypto.randomUUID(), name, role, hash: sha(token).toString('hex'), created: new Date().toISOString() }); writeJson(F.tokens, tokens);
          audit(who, 'crea token ' + role, name); return send(res, 201, { token, name, role });
        }
        const d = /^\/api\/tokens\/([\w-]+)$/.exec(p);
        if (req.method === 'DELETE' && d) { audit(who, 'revoca token', d[1]); tokens = tokens.filter((t) => t.id !== d[1]); writeJson(F.tokens, tokens); return send(res, 200, { ok: true }); }
      }
      return send(res, 404, { error: 'Non trovato.' });
    }
    if (req.method === 'GET' && STATIC_OK.has(p)) {
      const file = p === '/' ? '/index.html' : p, full = path.join(STATIC_DIR, file);
      if (!full.startsWith(STATIC_DIR) || !fs.existsSync(full)) return send(res, 404, 'Non trovato', 'text/plain');
      return send(res, 200, fs.readFileSync(full), MIME[path.extname(full)] || 'application/octet-stream', { 'cache-control': 'no-cache' });
    }
    send(res, 404, 'Non trovato', 'text/plain');
  } catch (e) { console.error(e); send(res, 500, { error: 'Errore interno.' }); }
});
server.listen(PORT, HOST, () => console.log(`Planner in ascolto su http://${HOST}:${PORT} (dati: ${DATA_DIR})`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });

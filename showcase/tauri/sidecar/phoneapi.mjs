// The phone link: a small HTTP API (Node built-ins only) that makes the character reachable from the
// user's iPhone — its front desk. The Mac stays the brain: the phone can read the same state the console
// window shows (consoleState), follow the conversation, and send words that go through the same enqueue
// path as the console's chat. No screen operation, nothing else.
//
// It runs only while the phoneLink setting is on. Every request needs the pairing token as a Bearer
// token: the token is made up on first enable, kept in Data/phone-token.json (0600, never in the repo or
// the settings), shown in the panel, and typed into the phone once. The port answers on every interface
// so the phone can reach it on the same Wi-Fi or over Tailscale; the token is the only guard, and the
// traffic is plain HTTP — the panel's words say as much.
import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './datadir.mjs';

export const PHONE_PORT = Number(process.env.ROAMIES_PHONE_PORT) || 8791;
export const PHONE_TOKEN_FILE = path.join(DATA_DIR, 'phone-token.json');
const CHAT_KEEP = 60; // conversation lines the phone can scroll back through
const SAY_MAX = 4000; // a sent message, capped like the console's
const BODY_MAX = 16_384;

/** A fresh pairing token: 32 random characters, URL-safe, typed once into the phone. */
export const newPhoneToken = () => randomBytes(24).toString('base64url');

const tokenOk = (t) => typeof t === 'string' && t.length >= 20;

/** The saved token in a token file, or null when there is none (or it's unreadable/short). */
export function readPhoneToken(file = PHONE_TOKEN_FILE) {
  try {
    const t = JSON.parse(readFileSync(file, 'utf8'))?.token;
    return tokenOk(t) ? t : null;
  } catch { return null; }
}

/** Saves a token private (0600), the way the store keeps every data file. Returns the token. */
export function writePhoneToken(file, token) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ token, madeAt: Date.now() }, null, 2), { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch {} // the mode above only applies when the file is created
  return token;
}

/** The file's token, making one up (and saving it) when there is none yet. */
export const ensurePhoneToken = (file = PHONE_TOKEN_FILE) => readPhoneToken(file) ?? writePhoneToken(file, newPhoneToken());

const authed = (req, token) => {
  const h = String(req.headers?.authorization ?? '');
  if (!token || !h.startsWith('Bearer ')) return false;
  const given = Buffer.from(h.slice(7)), want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
};

/**
 * The phone link itself. `getState()` builds the console's state payload, `say(text)` sends words the
 * console_say way, `observe(msg)` is fed the ui() mirror so /chat can follow the conversation, and
 * `noteUser(text)` records words that came from somewhere other than the phone (the console's chat).
 * fs and the clock are injectable for tests: tokenFile stands in for Data/phone-token.json.
 */
export function createPhoneLink({ tokenFile = PHONE_TOKEN_FILE, port = PHONE_PORT, getState = () => ({}), say = () => {}, log = () => {}, now = Date.now } = {}) {
  let server = null, token = null, seq = 0;
  const chat = []; // [{ id, role: 'user' | 'assistant' | 'error', text, at }]
  let draft = null; // the assistant's line still streaming in: { entry, done }

  const push = (role, text) => {
    const entry = { id: ++seq, role, text, at: now() };
    chat.push(entry);
    if (chat.length > CHAT_KEEP) chat.splice(0, chat.length - CHAT_KEEP);
    return entry;
  };

  // The ui() mirror, in the console's own reading of it: agent text events stream into one line until
  // 'done'; a 'say' outside a turn is its own line; a question is a line of its own.
  const observe = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'say' && typeof msg.text === 'string' && msg.text) { draft = null; push('assistant', msg.text); return; }
    if (msg.kind === 'ask') { draft = null; const q = msg.prompt || msg.placeholder; if (q) push('assistant', String(q)); return; }
    if (msg.kind !== 'agent') return;
    const e = msg.e ?? {};
    if (e.type === 'start') draft = { entry: push('assistant', ''), done: false };
    else if (e.type === 'text' && typeof e.text === 'string') {
      if (!draft) draft = { entry: push('assistant', ''), done: false };
      draft.entry.text += e.text;
    } else if (e.type === 'done') draft = null;
    else if (e.type === 'error') { draft = null; push('error', String(e.message ?? 'エラーが起きました。')); }
  };
  const noteUser = (text) => { draft = null; push('user', String(text)); };

  const json = (res, code, body) => {
    const s = JSON.stringify(body);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(s) });
    res.end(s);
  };

  const handle = async (req, res) => {
    if (!authed(req, token)) return json(res, 401, { error: 'unauthorized' });
    const url = new URL(req.url ?? '/', 'http://phone');
    if (req.method === 'GET' && url.pathname === '/state') return json(res, 200, getState());
    if (req.method === 'GET' && url.pathname === '/chat') return json(res, 200, { events: chat.filter((e) => e.text || e.role !== 'assistant') });
    if (req.method === 'POST' && url.pathname === '/say') {
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > BODY_MAX) return json(res, 413, { error: 'too large' }); }
      let text = null;
      try { text = JSON.parse(body)?.text; } catch { return json(res, 400, { error: 'bad json' }); }
      if (typeof text !== 'string' || !text.trim()) return json(res, 400, { error: 'text required' });
      const t = text.trim().slice(0, SAY_MAX);
      noteUser(t);
      say(t);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'not found' });
  };

  return {
    /** Starts listening; resolves the port actually bound (0 in tests picks a free one). */
    async start() {
      if (server) return server.address()?.port ?? port;
      token = ensurePhoneToken(tokenFile);
      server = http.createServer((req, res) => handle(req, res).catch((e) => { log('phone_error', { message: String(e?.message ?? e).slice(0, 200) }); try { json(res, 500, { error: 'internal' }); } catch {} }));
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '0.0.0.0', resolve); });
      const at = server.address()?.port ?? port;
      log('phone_start', { port: at });
      return at;
    },
    async stop() {
      if (!server) return;
      const s = server; server = null;
      await new Promise((resolve) => s.close(() => resolve()));
      log('phone_stop', {});
    },
    get running() { return !!server; },
    get port() { return server?.address()?.port ?? port; },
    /** The current pairing token (making the file on first ask), for the panel to show. */
    token: () => token ?? (token = ensurePhoneToken(tokenFile)),
    /** A new token, saved and in force at once; the phone pairs again with it. */
    regenerate() { token = writePhoneToken(tokenFile, newPhoneToken()); log('phone_token', { made: true }); return token; },
    observe, noteUser,
    chat: () => chat.slice(),
  };
}

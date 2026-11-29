// The hub watcher: Muse (the background agent in the Roamies × Muse setup) leaves its answers as files in a
// shared folder — the hub, a git clone on this computer (~/RoamiesHub, or ROAMIES_HUB_DIR). New files in its
// outbox/ and digest/ become agent news, so the chat passes them on like a background agent's result (the desk
// in agents.mjs). Watching is plain fs: no model wakes until a file is really there, so idling costs nothing.
// A file's words are read only through checkRead (safety.mjs), like every other read in the app, and a file
// safety blocks (a key dropped in the hub, a link pointing at one) is never passed on. Syncing the hub with
// git is not the watcher's job: the hub skill and the Mac's sync script do that, through the usual checks.
// The watcher also tracks outstanding requests (a req-<id>.md in inbox/ with no res-<id>.md in outbox/ yet)
// and reports the waiting state through onWaiting, so the character can visibly wait for Muse's answer.
// The state is worked out from the folders on every scan — nothing is remembered — so a restart recovers it
// as it stands, and a request's age is its file's mtime, which a restart can't reset.
import fs from 'node:fs';
import path from 'node:path';
import { BLOCK, checkRead } from './safety.mjs';
import { DIR, readJson, writeJson } from './store.mjs';

export const HUB_DIRS = ['outbox', 'digest'];
// A request unanswered this long stops being an active wait and softens to a quiet note (see hubWaiting).
export const WAIT_STALE_MS = 10 * 60_000;
const STATE = path.join(DIR, 'hubwatch.json');
const REPORT_MAX = 1200; // an agent's report cap (agents.mjs); the chat reads the whole file with read_file
const READ_MAX = 8192; // of a file, for its news item: enough for the outcome and the report cap above

/** One hub file's news item, in the shape agentNews (agents.mjs) makes, from its name and words. Pure. */
export function hubItem({ rel, name, text, place, old }) {
  const body = String(text ?? '').trim();
  const head = body.split('\n').map((l) => l.trim()).find((l) => l && !/^#+$/.test(l)) ?? '';
  const outcome = head.replace(/^#+\s*/, '').slice(0, 90) || name;
  const report = body.length > REPORT_MAX ? `${body.slice(0, REPORT_MAX)}\n… (the rest is in the file: ${place})` : body;
  return { id: `hub:${rel}`, title: name, type: 'hub', kind: 'done', old: !!old, outcome, report: report || null, needs_you: null, files: [name], place, question: null, reason: null, asked: null };
}

/** The id inside a request file's name ("req-<id>.md" → "<id>"), or null for any other name. Pure. */
export const hubReqId = (name) => (typeof name === 'string' && name.startsWith('req-') && name.endsWith('.md') ? name.slice(4, -3) || null : null);
/** The id inside an answer file's name ("res-<id>.md" → "<id>"), or null. A status-<id>.md is progress, not
 *  an answer, so it never matches here. Pure. */
export const hubResId = (name) => (typeof name === 'string' && name.startsWith('res-') && name.endsWith('.md') ? name.slice(4, -3) || null : null);

/** The waiting state, from the hub's request files ([{ id, at }], at = each file's mtime) and the ids that
 *  have answers. A request with no answer is outstanding, and the wait lasts until every one is answered.
 *  While any outstanding request is younger than WAIT_STALE_MS the state is active; when all of them are
 *  older it softens. The same rule runs on the first scan after a launch, so an old unanswered request
 *  found then is only ever the soft note, never a stuck alarm — and since ages come from mtimes, a restart
 *  recovers exactly the state the folders say. Pure. */
export function hubWaiting(reqs, answered, now = Date.now()) {
  const out = (reqs ?? []).filter((r) => r && r.id && !answered?.has(r.id));
  if (!out.length) return { on: false, soft: false, count: 0, since: null, ids: [] };
  const active = out.some((r) => now - r.at < WAIT_STALE_MS);
  return { on: true, soft: !active, count: out.length, since: Math.min(...out.map((r) => r.at)), ids: out.map((r) => r.id).sort() };
}

/** The waiting state's line, in the hub's two languages. Pure. */
export function hubWaitText({ soft, count }, lang) {
  if (lang === 'ja') return soft ? 'Muse の返事はまだ来ていません' : count > 1 ? `Muse の返事を待っています（${count}件）` : 'Muse の返事を待っています';
  return soft ? 'Still no reply from Claude' : count > 1 ? `Waiting for Muse's replies (${count})` : "Waiting for Muse's reply";
}

const readHead = (abs, cap = READ_MAX) => {
  const fd = fs.openSync(abs, 'r');
  try { const buf = Buffer.alloc(cap); return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, cap, 0)); } finally { fs.closeSync(fd); }
};

/** Watches one hub folder. news() and markTold() speak the desk's language (agents.mjs's newsDesk), so the
 *  chat's desk can mix hub items with agent items: hub ids start "hub:", the rest are not its business.
 *  `home` is whose home checkRead judges by; `stateFile` is where what's been told is remembered.
 *  onWaiting(state) is called whenever the waiting display state changes (on/off, softened, or the count),
 *  and waiting() says where it stands now. */
export function createHubWatch({ home, dir = process.env.ROAMIES_HUB_DIR || path.join(home, 'RoamiesHub'), launchAt = Date.now(), stateFile = STATE, log = () => {}, onWaiting = () => {}, nowFn = () => Date.now() } = {}) {
  // rel ("outbox/name.md") → { sig, told, old, item }. item is built once per version of a file, so the
  // desk's every-second news() stays a map walk.
  const files = new Map();
  let watchers = [], timer = null, deb = null, started = false, loaded = false;
  // The waiting state as last reported (hubWaiting's shape); recomputed from the folders on every scan.
  let waitState = { on: false, soft: false, count: 0, since: null, ids: [] };

  const load = () => {
    loaded = true;
    const s = readJson(stateFile, { backup: true });
    if (s?.version !== 1 || s.dir !== dir || !s.files || typeof s.files !== 'object') return;
    // Anything remembered was first seen before this launch, so it counts as old news (agents.mjs's rule).
    for (const [rel, e] of Object.entries(s.files)) if (e && typeof e.sig === 'string') files.set(rel, { sig: e.sig, told: !!e.told, old: true, item: null, at: 0 });
  };
  const save = () => {
    const out = {};
    for (const [rel, e] of files) out[rel] = { sig: e.sig, told: e.told };
    writeJson(stateFile, { version: 1, dir, files: out }, { backup: true });
  };

  /** Looks at the hub folders once: new files and changed ones become untold news, gone ones are forgotten. */
  const scan = () => {
    if (!loaded) load();
    let changed = false;
    const seen = new Set();
    for (const sub of HUB_DIRS) {
      let names = [];
      try { names = fs.readdirSync(path.join(dir, sub)); } catch { continue; }
      for (const name of names) {
        if (name.startsWith('.')) continue; // .gitkeep and friends are plumbing, not news
        const abs = path.join(dir, sub, name);
        let st;
        try { st = fs.statSync(abs); } catch { continue; }
        if (!st.isFile()) continue;
        const rel = `${sub}/${name}`;
        seen.add(rel);
        const sig = `${st.size}:${Math.round(st.mtimeMs)}`;
        const prev = files.get(rel);
        if (prev?.sig === sig) { if (!prev.at) prev.at = st.mtimeMs; continue; }
        files.set(rel, { sig, told: false, old: st.mtimeMs < launchAt, item: null, at: st.mtimeMs });
        changed = true;
      }
    }
    for (const rel of [...files.keys()]) if (!seen.has(rel)) { files.delete(rel); changed = true; }
    if (changed) save();
    scanWaiting();
    return changed;
  };

  /** Works out the waiting state from inbox/ and outbox/ (names and mtimes only — no file is read) and
   *  reports it when the display state changed: a request landing, its answer landing, or the wait
   *  softening as the oldest requests cross WAIT_STALE_MS (the 60 s rescan catches that crossing). */
  const scanWaiting = () => {
    const answered = new Set();
    let names = [];
    try { names = fs.readdirSync(path.join(dir, 'outbox')); } catch { names = []; }
    for (const n of names) { const id = hubResId(n); if (id) answered.add(id); }
    const reqs = [];
    try { names = fs.readdirSync(path.join(dir, 'inbox')); } catch { names = []; }
    for (const n of names) {
      const id = hubReqId(n);
      if (!id || answered.has(id)) continue;
      let st;
      try { st = fs.statSync(path.join(dir, 'inbox', n)); } catch { continue; }
      if (st.isFile()) reqs.push({ id, at: st.mtimeMs });
    }
    const next = hubWaiting(reqs, answered, nowFn());
    const changed = next.on !== waitState.on || next.soft !== waitState.soft || next.count !== waitState.count;
    waitState = next;
    if (changed) { try { onWaiting({ ...next }); } catch { /* a display callback must never break the watch */ } }
  };

  /** One file's news item, built once per version and kept on its entry: the file's words go through
   *  checkRead first, and a file safety blocks (or one that vanished mid-scan) is buried — marked told,
   *  never passed on — and reads as null here, exactly as it stays out of news(). */
  const itemFor = (rel, e) => {
    if (e.item) return e.item;
    const abs = path.join(dir, rel);
    const v = checkRead(abs, home);
    if (v.level === BLOCK) { e.told = true; save(); log('hub_blocked', { rel, reason: v.reason }); return null; }
    let text;
    try { text = readHead(abs); } catch { e.told = true; save(); return null; }
    e.item = hubItem({ rel, name: path.basename(rel), text, place: abs, old: e.old });
    return e.item;
  };

  const news = () => {
    const out = [];
    for (const [rel, e] of files) {
      if (e.told) continue;
      const item = itemFor(rel, e);
      if (item) out.push(item);
    }
    return out.sort((a, b) => (a.old - b.old) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  };

  /** The work board (the console window's Work view): every answer and digest on file, newest first,
   *  told or not, with the same outcome line news() would use. A file safety blocks is left out, as it
   *  is from news. Read-only: asking for the board never marks anything told. */
  const board = (limit = 30) => {
    const out = [];
    for (const [rel, e] of files) {
      const item = itemFor(rel, e);
      if (!item) continue;
      out.push({ rel, sub: rel.split('/')[0], name: item.title, outcome: item.outcome, told: e.told, old: e.old, at: e.at ?? 0 });
    }
    return out.sort((a, b) => (b.at - a.at) || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0)).slice(0, Math.max(0, limit));
  };

  const markTold = (ids) => {
    let changed = false;
    for (const id of ids ?? []) {
      if (!String(id).startsWith('hub:')) continue;
      const e = files.get(String(id).slice(4));
      if (e && !e.told) { e.told = true; changed = true; }
    }
    if (changed) save();
  };

  const poke = () => { scan(); arm(); };
  const onFs = () => { clearTimeout(deb); deb = setTimeout(poke, 200); deb.unref?.(); };
  function arm() {
    for (const w of watchers) try { w.close(); } catch {}
    watchers = [];
    // The hub root as well as each watched folder, so a folder made later (the first git pull) gets a watcher.
    // inbox/ is watched too — not for news, but so a request landing starts the waiting state at once.
    for (const p of [dir, ...HUB_DIRS.map((s) => path.join(dir, s)), path.join(dir, 'inbox')]) {
      try { const w = fs.watch(p, onFs); w.on('error', () => {}); w.unref?.(); watchers.push(w); } catch {}
    }
  }

  const start = () => {
    if (started) return;
    started = true;
    load();
    scan();
    arm();
    // A slow rescan too: fs.watch can miss an event (a laptop asleep while the hub changed), and a folder
    // listing costs no model call, so idling stays free either way.
    timer = setInterval(poke, 60_000);
    timer.unref?.();
  };
  const stop = () => {
    started = false;
    clearTimeout(deb);
    if (timer) clearInterval(timer);
    timer = null;
    for (const w of watchers) try { w.close(); } catch {}
    watchers = [];
  };

  return { dir, scan, news, board, markTold, start, stop, waiting: () => ({ ...waitState }) };
}

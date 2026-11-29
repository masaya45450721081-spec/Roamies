// The approval-card watcher: Muse's approval cards appear inside the Muse app, and until now the
// character only found one when the user went looking. This polls that one app's window through the
// hands helper (the same read the focus check uses) and matches words locally, so no model wakes until
// a card is really there — the same watcher-over-polling shape as the hub watcher. A card is an
// Allow/Approve button with a Don't allow/Deny button near it in the control list. When one appears it
// becomes desk news (ids start "card:"), so the character can say a card is waiting and offer the
// approval-B routine from the Claude Hub skill. The watcher only ever reads: it never presses anything,
// and approving still takes the user's own word, exactly as approval-B has always required.
//
// What a real window read looks like (hands/main.swift's walk + pageText) shapes the matching:
// the controls are interactive elements only — the card's prose is NOT among them, it arrives as loose
// text after every control — and labels are cut at 80 characters. So the button pair is found among the
// controls, the card's words are taken from the tail of the loose text (a card sits at the newest end
// of the conversation), and the fingerprint is built from those words with digit runs collapsed, so a
// ticking clock or a reshuffled sidebar doesn't make the same card announce twice.
import { createHash } from 'node:crypto';

export const CARD_POLL_MS = 15_000;
export const CARD_REMIND_MS = 3 * 60_000; // a told card still on screen is offered again after this
export const CARD_UNSEEN_DROP_MS = 10 * 60_000; // a card unseen this long (app on another desktop) is let go
const NEAR = 14; // the two buttons can be this many lines apart and still be one card

// Detection labels only: approval-B still presses just the plain Allow/Approve (see the hub skill),
// never an "always" variant — but a card whose only allow-side button says "Allow always" is still a
// card the user should hear about. Apostrophes are unified before matching (normLabel).
const ALLOW = /^(allow|approve|allow once|approve once|allow always|yes|confirm|continue)$/i;
const DENY = /^(don't allow|deny|reject|not now|cancel|no|dismiss)$/i;

const normLabel = (s) => String(s ?? '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/\s*\([^)]*\)\s*$/, '').trim();

/** A hands window read flattened to lines for matching: one control label per line, buttons marked,
 *  then the window's loose text (on-screen text first, then the scrolled-out text). Pure. */
export function windowLines(res) {
  return windowParts(res).lines;
}

/** The same read as { lines, texts }: lines for button matching, texts (the loose page text alone)
 *  for the card's own words. Pure. */
export function windowParts(res) {
  const lines = [];
  for (const c of res?.controls ?? []) {
    const label = String(c?.label ?? '').trim();
    if (label) lines.push(/button/i.test(String(c?.role ?? '')) ? `button: ${label}` : label);
    if (c?.value) lines.push(String(c.value));
  }
  const texts = [];
  for (const key of ['texts', 'elsewhere']) {
    const raw = res?.[key];
    for (const t of Array.isArray(raw) ? raw : raw ? [raw] : []) texts.push(String(t));
  }
  return { lines: [...lines, ...texts], texts };
}

/** Finds an approval card: the closest allow/deny button pair within NEAR lines of the control list.
 *  Returns the card's region text (the buttons' neighbourhood plus the tail of the loose text, where
 *  the card's own words live), a short summary and a fingerprint of those words (digit runs collapsed,
 *  so the same card fingerprints the same while clocks and counters move), or null. Pure. */
export function findCard(lines, texts = []) {
  const ls = (lines ?? []).map((l) => String(l ?? ''));
  const allows = [], denies = [];
  ls.forEach((l, i) => {
    if (!l.startsWith('button: ')) return;
    const label = normLabel(l.slice('button: '.length));
    if (ALLOW.test(label)) allows.push(i);
    if (DENY.test(label)) denies.push(i);
  });
  let allowAt = -1, denyAt = -1, best = Infinity;
  for (const a of allows) for (const d of denies) {
    const dist = Math.abs(a - d);
    if (dist < best) { best = dist; allowAt = a; denyAt = d; }
  }
  if (allowAt < 0 || best > NEAR) return null;
  const from = Math.max(0, Math.min(allowAt, denyAt) - 5);
  const to = Math.min(ls.length, Math.max(allowAt, denyAt) + 3);
  const region = ls.slice(from, to).map((l) => l.replace(/^button: /, '')).filter((l) => l.trim());
  const inRegion = new Set(region);
  const tail = [...new Set((texts ?? []).map((t) => String(t ?? '').trim()).filter(Boolean))]
    .filter((t) => !inRegion.has(t)).slice(-6);
  const words = [...region, ...tail];
  const text = words.join('\n');
  const plain = words.map((l) => normLabel(l)).filter((l) => !ALLOW.test(l) && !DENY.test(l)).join(' ').replace(/\s+/g, ' ');
  const stable = plain.replace(/\d+/g, '#');
  const fp = createHash('sha1').update(`${normLabel(ls[allowAt])}|${normLabel(ls[denyAt])}|${stable}`).digest('hex').slice(0, 12);
  const summary = plain.slice(0, 220);
  return { fp, text, summary };
}

/** One card's news item, in the shape agentNews (agents.mjs) makes. Pure. */
export function cardItem(card) {
  return {
    id: `card:${card.fp}`, title: 'Muse app approval card', type: 'card', kind: 'done', old: false,
    outcome: 'An approval card is waiting in the Muse app.',
    report: `The card shows (from the watcher's last look; the wording may be partial):\n${card.text}\nIf they want to deal with it by voice, follow the Claude Hub skill's approval-B routine: read the card aloud word for word first (a fresh read_window on the Muse app — that fresh read is the one that counts), and press Allow only if they clearly say 承認して. Never press it unasked.`,
    needs_you: null, files: [], place: null, question: null, reason: null, asked: null,
  };
}

/** Polls one app's window for an approval card. `read` returns the window's lines (windowLines), a
 *  { lines, texts } pair (windowParts), null when the app is not open (no card), or undefined when the
 *  window can't be seen right now (another desktop, a transient failure: keep the state). news() and
 *  markTold() speak the desk's language, like the hub watcher's: card ids start "card:". A card that
 *  was passed on but is still on screen after remindMs is offered once more — the desk counts a news
 *  turn as told the moment it starts, however it goes, so without this a lost turn would lose the card
 *  for good. A card unseen for unseenDropMs (the app sitting on another desktop) is let go; if it is
 *  still there when the window comes back, it is seen and announced afresh. */
export function createCardWatch({ read, intervalMs = CARD_POLL_MS, remindMs = CARD_REMIND_MS, unseenDropMs = CARD_UNSEEN_DROP_MS, now = Date.now, log = () => {} } = {}) {
  let current = null; // the findCard result on screen now, or null
  let told = false; // the current card has been passed on
  let toldAt = 0; // when it was last passed on (for the reminder)
  let unseenSince = null; // when the window last became unseeable, or null while it can be seen
  let timer = null, started = false, reading = false;

  const poll = async () => {
    if (reading) return;
    reading = true;
    try {
      const got = await read();
      if (got === undefined) { // can't see the window: say nothing either way, but don't hold a card forever
        if (unseenSince == null) unseenSince = now();
        if (current && now() - unseenSince >= unseenDropMs) {
          log('card_unseen_gone', { fp: current.fp });
          current = null;
          told = false;
        }
        return;
      }
      unseenSince = null;
      const card = got ? findCard(got.lines ?? got, got.texts ?? []) : null;
      if (!card) {
        if (current) log('card_gone', {});
        current = null;
        told = false;
      } else if (card.fp !== current?.fp) {
        current = card;
        told = false;
        log('card_seen', { fp: card.fp });
      }
    } catch { /* a helper error is a quiet tick */ } finally { reading = false; }
  };

  const news = () => (current && (!told || now() - toldAt >= remindMs) ? [cardItem(current)] : []);
  const markTold = (ids) => {
    for (const id of ids ?? []) if (current && String(id) === `card:${current.fp}`) { told = true; toldAt = now(); }
  };

  const start = () => {
    if (started) return;
    started = true;
    poll();
    timer = setInterval(poll, intervalMs);
    timer.unref?.();
  };
  const stop = () => {
    started = false;
    if (timer) clearInterval(timer);
    timer = null;
  };

  return { poll, news, markTold, start, stop, current: () => current };
}

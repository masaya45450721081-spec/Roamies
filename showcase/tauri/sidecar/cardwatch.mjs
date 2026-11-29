// The approval-card watcher: Muse's approval cards appear inside the Muse app, and until now the
// character only found one when the user went looking. This polls that one app's window through the
// hands helper (the same read the focus check uses) and matches words locally, so no model wakes until
// a card is really there — the same watcher-over-polling shape as the hub watcher. A card is an
// Allow/Approve button with a Don't allow/Deny button near it in the control list. When one appears it
// becomes desk news (ids start "card:"), so the character can say a card is waiting and offer the
// approval-B routine from the Claude Hub skill. The watcher only ever reads: it never presses anything,
// and approving still takes the user's own word, exactly as approval-B has always required.
import { createHash } from 'node:crypto';

export const CARD_POLL_MS = 15_000;
const NEAR = 14; // the two buttons can be this many lines apart and still be one card

const ALLOW = /^(allow|approve|allow once|approve once)$/i;
const DENY = /^(don’t allow|don't allow|deny|reject|not now)$/i;

/** A hands window read flattened to lines for matching: one control label per line, buttons marked,
 *  then the window's loose text. Pure. */
export function windowLines(res) {
  const out = [];
  for (const c of res?.controls ?? []) {
    const label = String(c?.label ?? '').trim();
    if (label) out.push(/button/i.test(String(c?.role ?? '')) ? `button: ${label}` : label);
    if (c?.value) out.push(String(c.value));
  }
  const texts = Array.isArray(res?.texts) ? res.texts : res?.texts ? [res.texts] : [];
  for (const t of texts) out.push(String(t));
  return out;
}

/** Finds an approval card in a window's lines: an allow button and a deny button near each other.
 *  Returns the card's region text, a short summary and a fingerprint of the region (so the same card
 *  announces once and a different card announces again), or null. Pure. */
export function findCard(lines) {
  const ls = (lines ?? []).map((l) => String(l ?? ''));
  let allowAt = -1, denyAt = -1;
  ls.forEach((l, i) => {
    if (!l.startsWith('button: ')) return;
    const label = l.slice('button: '.length).trim();
    if (allowAt < 0 && ALLOW.test(label)) allowAt = i;
    if (denyAt < 0 && DENY.test(label)) denyAt = i;
  });
  if (allowAt < 0 || denyAt < 0 || Math.abs(allowAt - denyAt) > NEAR) return null;
  const from = Math.max(0, Math.min(allowAt, denyAt) - 5);
  const to = Math.min(ls.length, Math.max(allowAt, denyAt) + 3);
  const region = ls.slice(from, to).map((l) => l.replace(/^button: /, '')).filter((l) => l.trim());
  const text = region.join('\n');
  const fp = createHash('sha1').update(text).digest('hex').slice(0, 12);
  const summary = region.filter((l) => !ALLOW.test(l.trim()) && !DENY.test(l.trim())).join(' ').slice(0, 220);
  return { fp, text, summary };
}

/** One card's news item, in the shape agentNews (agents.mjs) makes. Pure. */
export function cardItem(card) {
  return {
    id: `card:${card.fp}`, title: 'Muse app approval card', type: 'card', kind: 'done', old: false,
    outcome: 'An approval card is waiting in the Muse app.',
    report: `The card shows:\n${card.text}\nIf they want to deal with it by voice, follow the Claude Hub skill's approval-B routine: read the card aloud word for word first (a fresh read_window on the Muse app), and press Allow only if they clearly say 承認して. Never press it unasked.`,
    needs_you: null, files: [], place: null, question: null, reason: null, asked: null,
  };
}

/** Polls one app's window for an approval card. `read` returns the window's lines (windowLines), null
 *  when the app is not open (no card), or undefined when the read failed transiently (keep the state).
 *  news() and markTold() speak the desk's language, like the hub watcher's: card ids start "card:". */
export function createCardWatch({ read, intervalMs = CARD_POLL_MS, log = () => {} } = {}) {
  let current = null; // the findCard result on screen now, or null
  let told = false; // the current card has been passed on
  let timer = null, started = false, reading = false;

  const poll = async () => {
    if (reading) return;
    reading = true;
    try {
      const lines = await read();
      if (lines === undefined) return; // a failed read says nothing either way
      const card = lines ? findCard(lines) : null;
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

  const news = () => (current && !told ? [cardItem(current)] : []);
  const markTold = (ids) => {
    for (const id of ids ?? []) if (current && String(id) === `card:${current.fp}`) told = true;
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

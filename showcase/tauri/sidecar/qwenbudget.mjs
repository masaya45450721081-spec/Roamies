// The monthly Qwen budget: how many characters have been sent to Qwen this month, kept in a small JSON
// file in the data folder (the hub watcher's pattern: readJson/writeJson, a version field, a corrupt file
// just starts again). Qwen bills per input character, so characters are the unit the cap is set in too;
// the panel turns them into dollars at Plus's price. The counter rolls over on its own: the first read or
// count in a new month starts that month from zero, which is also what lifts the cap's fallback to the
// Mac's voice. `notified` remembers that this month's switch to the Mac's voice has already been said out
// loud, so it's mentioned once, not on every reply until the month turns.
import path from 'node:path';
import { DIR, readJson, writeJson } from './store.mjs';

export const QWEN_USAGE_FILE = path.join(DIR, 'qwen-usage.json');
// 'YYYY-MM' for a date, in this computer's own timezone (the month the user lives in).
export const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** A budget over a state file. now: a Date source, so tests can move the month. */
export function createQwenBudget({ file = QWEN_USAGE_FILE, now = () => new Date(), log = () => {} } = {}) {
  let state = null; // { month, chars, notified }
  const save = () => writeJson(file, { version: 1, ...state }, { backup: true });
  const load = () => {
    if (state) return;
    const s = readJson(file, { backup: true });
    state = s?.version === 1 && typeof s.month === 'string' && Number.isFinite(s.chars)
      ? { month: s.month, chars: s.chars, notified: !!s.notified }
      : { month: monthKey(now()), chars: 0, notified: false };
    roll();
  };
  // A new month starts from zero — and the fallback notice may be said again.
  const roll = () => {
    const m = monthKey(now());
    if (state.month === m) return;
    state = { month: m, chars: 0, notified: false };
    save();
    log('qwen_budget_month', { month: m });
  };
  return {
    /** Count characters sent (every Qwen call counts, filler lines included). */
    add(n) {
      load();
      roll();
      if (!(n > 0)) return;
      state.chars += Math.floor(n);
      save();
    },
    /** Characters sent this month. */
    used() { load(); roll(); return state.chars; },
    /** This month's key ('YYYY-MM'). */
    month() { load(); roll(); return state.month; },
    /** Is a cap of `cap` characters reached? A cap of 0 (or none) is no cap. */
    over(cap) { return cap > 0 && this.used() >= cap; },
    /** Has this month's switch to the Mac's voice already been said out loud? */
    notified() { load(); roll(); return state.notified; },
    markNotified() { load(); roll(); if (!state.notified) { state.notified = true; save(); } },
  };
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Nou's smooth rendering (jarvis.js): she is a presence of light, so she alone is drawn with real canvas
// gradients and arcs instead of LED cells — from the same state and formulas as her globe, so her timing
// and personality don't change. JARVIS and every other look keep the LED path.
const src = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
globalThis.window = { Roamie: {} };
new Function(src('../../../roamies/jarvis.js'))();
const R = window.Roamie;
assert.ok(R.nou && R.jarvis, 'both orbs load');

const st0 = () => ({ t: 1, dt: 0.016, mode: null, act: null, actA: 0, open: 1, look: [0, 0], sq: 0, wide: 0, dizzy: 0, happy: 0, sleepy: 0, voice: null, heard: 0, feel: null, spin: 0 });

// Only Nou has the smooth path.
assert.equal(R.jarvis.smoothGeom(st0(), 12), null, 'JARVIS stays on the LED globe');
const g = R.nou.smoothGeom(st0(), 12);
assert.ok(g && g.rings.length >= 5, 'Nou has smooth geometry, with her ring set');
assert.ok(new Set(g.rings.map((r) => r.kind)).size >= 3, 'the rings mix kinds: ticks, segments, dots, hairlines');
assert.ok(g.cross > 12 && g.cross < 12 * 1.6, 'cardinal crosshair marks ride a middle ring');

// Spin parity: the smooth path turns the globe exactly as the LED path does, frame for frame, so
// switching paths never changes her motion. (Both advance st.spin from the same state.)
for (const mode of [null, 'think', 'talk', 'listen']) for (const act of [null, 'hype', 'upset']) {
  const a = st0(), b = st0();
  a.mode = b.mode = mode; a.act = b.act = act;
  const cells = [];
  R.nou.body({ put: (x, y, l) => cells.push([x, y, l]), L: 4, th: () => 0.5 }, 50, 50, 12, a);
  R.nou.smoothGeom(b, 12);
  assert.equal(b.spin, a.spin, `spin parity (${mode}/${act})`);
  assert.ok(cells.length > 100, 'the LED globe still draws');
}

// The heart is the globe's heart: it swells with the voice, dims to a dot asleep, closes on a blink.
const idle = R.nou.smoothGeom(st0(), 12);
const talkSt = st0(); talkSt.mode = 'talk'; talkSt.voice = 0.9;
const talk = R.nou.smoothGeom(talkSt, 12);
assert.ok(talk.v > idle.v && talk.heart.r > idle.heart.r, 'the heart swells with the voice');
const sleepSt = st0(); sleepSt.sleepy = 1;
assert.ok(R.nou.smoothGeom(sleepSt, 12).heart.r < idle.heart.r * 0.6, 'asleep, the heart dims to a dot');
const blinkSt = st0(); blinkSt.open = 0;
assert.ok(R.nou.smoothGeom(blinkSt, 12).heart.ry < idle.heart.ry * 0.2, 'a blink closes the heart to a line');

// The rings keep the globe's radii and turn opposite ways; the scan arc is there only while thinking.
assert.ok(Math.abs(g.rings[0].r - 12 * 1.3) < 1e-9 && Math.abs(g.rings[1].r - 12 * 1.54) < 1e-9, 'the rings keep their radii');
const later = st0(); later.t = 2;
const g2 = R.nou.smoothGeom(later, 12);
assert.ok(g2.rings[0].off > g.rings[0].off && g2.rings[1].off < g.rings[1].off, 'the rings turn opposite ways');
assert.equal(g.think, null, 'no scan arc at rest');
assert.ok(R.nou.smoothGeom({ ...st0(), mode: 'think' }, 12).think, 'a scan arc while thinking');

// smoothDraw paints with gradients and dashed arcs, and refuses a look without the smooth path.
// Her LED palette, passed as callers pass it — the smooth path paints from its own botanical stops
// (BOT in jarvis.js), so these colours fill the signature, not the smooth drawing.
const PAL = [[4, 16, 18], [14, 92, 96], [40, 196, 184], [150, 246, 210], [247, 235, 199]];
const fakeCtx = () => {
  const calls = [];
  const grad = { addColorStop: (o, c) => calls.push(['stop', o, c]) };
  const ctx = new Proxy({}, {
    get: (_, p) => {
      if (p === 'createRadialGradient') return (...a) => { calls.push(['grad', ...a]); return grad; };
      return (...a) => { calls.push([String(p), ...a]); return undefined; };
    },
    set: (_, p, v) => { calls.push(['set', String(p), v]); return true; },
  });
  return { ctx, calls };
};
{
  const { ctx, calls } = fakeCtx();
  assert.equal(R.jarvis.smoothDraw(ctx, 0, 0, 5, g, PAL), false, 'JARVIS has no smooth drawing');
  assert.equal(R.nou.smoothDraw(ctx, 100, 100, 5, null, PAL), false, 'no geometry, no drawing');
  assert.equal(R.nou.smoothDraw(ctx, 100, 100, 5, g, PAL, 160), true, 'Nou paints smooth');
  const kinds = calls.map((c) => c[0]);
  assert.ok(kinds.filter((k) => k === 'grad').length >= 4, 'floor glow, outer glow, globe and heart are gradients');
  assert.ok(kinds.includes('ellipse') && kinds.includes('arc'), 'the globe, rings and ticks are smooth shapes');
  const dash = calls.find((c) => c[0] === 'setLineDash');
  assert.ok(dash && dash[1].length === 2 && dash[1][0] > dash[1][1] && dash[1][1] > 0, 'the rings are dashed, a gap in every nine steps');
  const stops = calls.filter((c) => c[0] === 'stop').map((c) => c[2]);
  assert.ok(stops.some((c) => c.includes('250,240,205')), 'the heart is Nou’s warm botanical ivory');
  assert.ok(stops.some((c) => { const m = c.match(/\d+/g).map(Number); return m[0] > 200 && m[1] > 200 && m[2] > 200 && m[0] >= m[2] && m[0] - m[2] >= 8 && m[0] - m[2] <= 48; }), 'botanical, as Yasuhara asked: the globe’s centre stop is nearly white and warm-tinted — red over blue by a small bias (薄い黄色), never the cool mint');
  assert.ok(!stops.some((c) => c.includes('150,246,210')), 'the saturated mint of her LED ramp never reaches the smooth path');
  const strokeAlphas = calls.filter((c) => c[0] === 'set' && c[1] === 'strokeStyle').map((c) => Number(c[2].match(/,([\d.]+)\)$/)[1]));
  assert.ok(strokeAlphas.length > 3 && strokeAlphas.every((a) => a <= 0.65), 'paler still: every ring, tick and crosshair stroke is faint');
}

// Routing: only Nou, only while fully shown, only in the body form — everything else is the LED globe.
{
  const kit = src('../../../roamies/10-dither.js');
  assert.match(kit, /look === 'nou' && pres\.state === 'shown' && !smoothBroken && J\.smoothGeom/, 'the kit routes only Nou, fully shown, to the smooth path');
  assert.match(kit, /J\.body\(k, bx \/ P, by \/ P, R \/ P, jst\)/, 'the LED globe remains the fallback');
  assert.match(kit, /smoothBroken = true/, 'a smooth failure latches back to the LED globe');
  const notch = src('../../../roamies/notch.js');
  assert.match(notch, /R\.nou\.smoothGeom\(jst, 10\.5\)/, 'the notch lens uses the smooth path for Nou');
  assert.match(notch, /if \(!smooth\) R\.nou\.body\(k, CELLS \/ 2 - 0\.5/, 'and falls back to the globe there');
}
console.log('nou smooth tests: passed');

// Shared helpers for the DA42 system extensions (Part 3: system schematics).
// Each extension module exports `meta` (static: schematics, parts, categories, labels, normal,
// scenario) and `create(ctx)`, which returns the live extension for createSystems(). `ctx` links
// the extensions of one controller: ctx.readings() gives the cockpit's smoothed engine values and
// each extension registers its model function (ctx.elec, ctx.fuel, ctx.power...) so the others
// can ask "who powers / feeds what" from the raw state at any time.

export const SIDES = [1, 2];
export const side = (n) => (n === 1 ? 'L' : 'R');
export const sideName = (n) => (n === 1 ? 'left' : 'right');
/** fail flag name, e.g. fk('alt', 1) -> 'fail.alt.l' */
export const fk = (base, n) => `fail.${base}.${n === 1 ? 'l' : 'r'}`;
export const toward = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
export const clamp01 = (v) => Math.max(0, Math.min(1, v));
export const pct = (v) => `${Math.round(clamp01(v) * 100)} %`;
export const fmt1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
export const thousands = (v) => Math.round(v).toLocaleString('en-US');

/** Mirror a left-side box (x, w) onto the right half of the 1000-wide schematic. */
export const mx = (x, w = 0) => 1000 - x - w;

/** Stop an engine because of a failure (fuel starvation, ECU power...). In flight the base logic
 *  feathers the propeller; if it refuses (last engine running) the state is forced. */
export function stopEngine(api, n, message) {
  const S = api.state;
  if (!S[`eng${n}`]) return;
  const r = api.set(`eng${n}`, false);
  if (!r.ok) {
    S[`eng${n}`] = false;
    if (!S.onGround) S[`feather${n}`] = true;
    api.emit({ type: 'state' });
  }
  if (message) api.emit({ type: 'info', message });
}

// ---- Failures mode helpers (same effect shape as the 737 scenarios)
/** a live effect line: 'ok' while the item still works, 'lost' when it doesn't */
export const eff = (text, ok) => ({ text, state: ok ? 'ok' : 'lost' });
/** an information line */
export const note = (text) => ({ text, state: 'info' });
/** in-flight cruise setup applied before a failure is injected */
export const IN_FLIGHT = { onGround: false, engines: true, gearLever: 'UP', flapLever: 'UP' };
/** last "things to know" line: where the summary comes from */
export const ref = (name) => `Checklist: ${name}. Condensed for study from the DA42 NG checklist and AFM; your approved AFM and checklist always govern.`;

// DA42 NG fuel system: a main tank in each wing, optional auxiliary tanks in the nacelles with
// electric transfer pumps, two electric low-pressure pumps per engine, the ON / CROSSFEED / OFF
// selectors, filters, the engine-driven high-pressure pump and common rail, and the return line
// through the fuel cooler. Quantities burn down with the engine fuel flow, sped up. Simplified study
// model: the architecture follows the published descriptions; flows and thresholds are representative.
import { SIDES, side, sideName, fk, fmt1, mx, stopEngine, eff, note, IN_FLIGHT, ref } from './common.js';

const MAIN_USABLE = 25.0; // US gal per wing (standard tanks)
const AUX_USABLE = 13.2; // US gal per nacelle (optional auxiliary tanks)
const LOW = 3.5; // low-level sensor (about 3 to 5 US gal remaining)
const SPEED = 20; // fuel burn speed-up
const XFER_GPH = 30; // transfer pump flow (representative)
const POSITIONS = ['ON', 'CROSSFEED', 'OFF'];

const STARVE_S = 8; // seconds without fuel pressure before the engine stops (simplified; time to run the FUEL PRES actions)

export const meta = {
  categories: [{ id: 'da42sys-fuel', label: 'Fuel' }],
  labels: {
    'fuel.lowL': ['L FUEL LOW', 'amber'], 'fuel.lowR': ['R FUEL LOW', 'amber'],
    'fuel.pressL': ['L FUEL PRES', 'red'], 'fuel.pressR': ['R FUEL PRES', 'red'],
    'fuel.auxEL': ['L AUX FUEL E', 'amber'], 'fuel.auxER': ['R AUX FUEL E', 'amber'],
  },
  normal: {
    fuelSel1: 'ON', fuelSel2: 'ON', fuelPump1: false, fuelPump2: false,
    'fuel.qty1': 22.0, 'fuel.qty2': 22.0, 'fuel.aux1': AUX_USABLE, 'fuel.aux2': AUX_USABLE, 'fuel.auxFitted': true,
    'fuel.xfer1': false, 'fuel.xfer2': false,
    'fail.fuelpump.l': false, 'fail.fuelpump.r': false, 'fail.xfer.l': false, 'fail.xfer.r': false,
  },
  scenario: [],
  schematics: [],
  parts: [],
};

export function create(ctx) {
  const starve = [0, 0];

  function model(S) {
    const el = ctx.elec(S);
    const qty = [S['fuel.qty1'], S['fuel.qty2']];
    const aux = [S['fuel.aux1'], S['fuel.aux2']];
    const fitted = !!S['fuel.auxFitted'];
    const rd = ctx.readings();
    const per = SIDES.map((n) => {
      const sel = S[`fuelSel${n}`];
      const src = sel === 'ON' ? n : sel === 'CROSSFEED' ? 3 - n : 0;
      const ecu = el.ecuBus[n - 1];
      const on = !!(S[`engMaster${n}`] || S[`eng${n}`]);
      const mainPump = on && ecu && !S[fk('fuelpump', n)];
      const auxPump = !!S[`fuelPump${n}`] && ecu;
      const avail = src > 0 && qty[src - 1] > 0.05;
      const press = (mainPump || auxPump) && avail;
      const run = !!S[`eng${n}`];
      const flow = run && press;
      const xferOn = fitted && !!S[`fuel.xfer${n}`] && el.mainPow[n - 1] && !S[fk('xfer', n)];
      const xfer = xferOn && aux[n - 1] > 0.05 && qty[n - 1] < MAIN_USABLE - 0.2;
      return {
        sel, src, ecu, on, mainPump, auxPump, avail, press, run, flow, xferOn, xfer,
        ff: flow ? rd.eng[n - 1].ff : 0, fuelT: rd.eng[n - 1].fuelT,
        pressLow: on && !press, auxEmpty: xferOn && aux[n - 1] <= 0.05,
      };
    });
    // a tank is being drawn from by any engine whose selector points at it
    const drawn = SIDES.map((t) => per.some((p) => p.flow && p.src === t));
    return { qty, aux, fitted, per, drawn, low: qty.map((q) => q < LOW) };
  }

  const ext = {
    id: 'fuel',
    model,
    state: {
      'fuel.qty1': 22.0, 'fuel.qty2': 22.0, 'fuel.aux1': AUX_USABLE, 'fuel.aux2': AUX_USABLE,
      'fuel.auxFitted': true, 'fuel.xfer1': false, 'fuel.xfer2': false,
      'fail.fuelpump.l': false, 'fail.fuelpump.r': false, 'fail.xfer.l': false, 'fail.xfer.r': false,
    },
    set(key, value, api) {
      const S = api.state;
      const starting = (n) => {
        if (S[`fuelSel${n}`] === 'OFF') S[`fuelSel${n}`] = 'ON'; // a start from the dock / Try it: selector ON
        const m = model(S).per[n - 1];
        if (!m.avail) return api.deny(`No fuel for the ${sideName(n)} engine: the tank it draws from is empty. Refuel (on the ground) or select CROSSFEED in flight.`);
        return undefined;
      };
      if ((key === 'eng1' || key === 'eng2') && value && !S[key]) return starting(key === 'eng1' ? 1 : 2);
      if (key === 'engines' && value) return starting(1) || starting(2);
      if ((key === 'start1' || key === 'start2') && !S[`eng${key.slice(-1)}`]) {
        const n = Number(key.slice(-1));
        if (S[`fuelSel${n}`] !== 'OFF' && !model(S).per[n - 1].avail) return api.deny(`No fuel for the ${sideName(n)} engine: the tank it draws from is empty.`);
      }
      if (key === 'fuel.xfer1' || key === 'fuel.xfer2') {
        if (value && !S['fuel.auxFitted']) return api.deny('This aircraft has no auxiliary tanks fitted (optional equipment). Select AUX TANKS: FITTED to try them.');
        S[key] = !!value;
        if (value) api.emit({ type: 'info', message: 'Auxiliary fuel transfer ON: the electric pump moves fuel from the nacelle tank into the main tank once there is room for it. The engines never feed from the auxiliary tank directly.' });
        return { ok: true };
      }
      if (key === 'fuel.auxFitted') {
        S[key] = !!value;
        if (!value) { S['fuel.xfer1'] = false; S['fuel.xfer2'] = false; }
        return { ok: true };
      }
      if (key === 'act.fuel.refuel') {
        if (!S.onGround) return api.deny('Refuelling is a ground job. In flight, balance the fuel with CROSSFEED instead.');
        if (S.eng1 || S.eng2) return api.deny('Shut both engines down before refuelling.');
        S['fuel.qty1'] = MAIN_USABLE; S['fuel.qty2'] = MAIN_USABLE;
        if (S['fuel.auxFitted']) { S['fuel.aux1'] = AUX_USABLE; S['fuel.aux2'] = AUX_USABLE; }
        api.emit({ type: 'info', message: 'Tanks filled with jet fuel (Jet A-1 here). Check the fuel type, drain samples and close the caps.' });
        return { ok: true };
      }
      return undefined;
    },
    update(dt, api) {
      const S = api.state;
      const m = model(S);
      const k = SPEED * dt / 3600;
      for (const n of SIDES) {
        const p = m.per[n - 1];
        if (p.flow) S[`fuel.qty${p.src}`] = Math.max(0, S[`fuel.qty${p.src}`] - p.ff * k);
        if (p.xfer) {
          const amt = Math.min(XFER_GPH * k, S[`fuel.aux${n}`], MAIN_USABLE - S[`fuel.qty${n}`]);
          S[`fuel.aux${n}`] -= amt; S[`fuel.qty${n}`] += amt;
        }
        // fuel starvation: no low-pressure supply for a moment and the engine stops
        starve[n - 1] = p.run && !p.press ? starve[n - 1] + dt : 0;
        if (starve[n - 1] > STARVE_S) {
          starve[n - 1] = 0;
          const why = !p.src ? 'the fuel selector is OFF' : !p.avail ? `the ${p.src === n ? 'own' : 'opposite'} tank it draws from is empty` : 'no electric fuel pump is running (no ECU bus power, or the pump failed)';
          stopEngine(api, n, `${side(n)} engine stopped: fuel starvation, ${why}.`);
        }
      }
    },
    compute(S) {
      const m = model(S);
      const cas = [];
      for (const n of SIDES) if (m.low[n - 1]) cas.push({ t: `${side(n)} FUEL LOW`, lvl: 'caut' });
      for (const n of SIDES) if (m.per[n - 1].pressLow) cas.push({ t: `${side(n)} FUEL PRES`, lvl: 'warn' });
      for (const n of SIDES) if (m.per[n - 1].auxEmpty) cas.push({ t: `${side(n)} AUX FUEL E`, lvl: 'caut' });
      return { ...m, cas };
    },
    ann(r) {
      return {
        'fuel.lowL': r.low[0], 'fuel.lowR': r.low[1],
        'fuel.pressL': r.per[0].pressLow, 'fuel.pressR': r.per[1].pressLow,
        'fuel.auxEL': r.per[0].auxEmpty, 'fuel.auxER': r.per[1].auxEmpty,
      };
    },
  };
  ctx.fuel = model;
  return ext;
}

// ------------------------------------------------------------------ schematic
const F = (c) => c.fuel;
const P = (c, n) => c.fuel.per[n - 1];

function sideNodes(n) {
  const L = n === 1;
  const bx = (x, w) => (L ? x : mx(x, w)); // mirrored box x
  const cx = (x) => (L ? x : 1000 - x); // mirrored centre x
  const S = side(n);
  return [
    { id: `eng${n}`, kind: 'source', label: `${L ? 'LEFT' : 'RIGHT'} ENGINE`, x: bx(120, 220), y: 24, w: 220, h: 54, part: 'da42sys-fuel-rail', active: (c) => P(c, n).flow,
      status: (c) => { const p = P(c, n); return p.flow ? `RUNNING · ${fmt1(p.ff)} GPH` : p.run ? 'NO FUEL PRESSURE' : 'STOPPED'; } },
    { id: `hp${n}`, kind: 'box', label: 'HP PUMP & RAIL', x: bx(120, 220), y: 100, w: 220, h: 46, part: 'da42sys-fuel-rail', active: (c) => P(c, n).flow,
      status: (c) => (P(c, n).flow ? `FUEL ${Math.round(P(c, n).fuelT)} °C` : 'NO FLOW') },
    { id: `filter${n}`, kind: 'box', label: 'FUEL FILTER', x: bx(120, 220), y: 168, w: 220, h: 34, part: 'da42sys-fuel-filter', active: (c) => P(c, n).press, status: (c) => (P(c, n).press ? 'FLOW' : '') },
    { id: `mp${n}`, kind: 'pump', label: 'MAIN PUMP', x: cx(175), y: 262, r: 22, part: 'da42sys-fuel-pumps', active: (c) => P(c, n).mainPump,
      status: (c) => (c.s[fk('fuelpump', n)] ? 'FAILED' : !P(c, n).on ? 'OFF' : !P(c, n).ecu ? 'NO POWER' : 'RUNNING') },
    { id: `ap${n}`, kind: 'pump', label: 'FUEL PUMP', x: cx(285), y: 262, r: 22, part: 'da42sys-fuel-pumps', active: (c) => P(c, n).auxPump,
      control: { key: `fuelPump${n}`, type: 'toggle' }, status: (c) => (!c.s[`fuelPump${n}`] ? 'OFF' : P(c, n).ecu ? 'ON' : 'NO POWER') },
    { id: `xp${n}`, kind: 'pump', label: 'XFER PUMP', x: cx(420), y: 262, r: 20, part: 'da42sys-fuel-aux', active: (c) => P(c, n).xfer,
      control: { key: `fuel.xfer${n}`, type: 'toggle' },
      status: (c) => { const p = P(c, n); if (!F(c).fitted) return 'NOT FITTED'; if (c.s[fk('xfer', n)]) return 'FAILED'; if (!c.s[`fuel.xfer${n}`]) return 'OFF'; if (p.auxEmpty) return 'EMPTY'; return p.xfer ? 'TRANSFER' : p.xferOn ? 'MAIN FULL' : 'NO POWER'; } },
    { id: `aux${n}`, kind: 'box', label: 'AUX TANK', x: bx(360, 120), y: 160, w: 120, h: 64, part: 'da42sys-fuel-aux', active: (c) => P(c, n).xfer,
      status: (c) => (F(c).fitted ? `${fmt1(F(c).aux[n - 1])} GAL` : 'NOT FITTED') },
    { id: `sel${n}`, kind: 'valve', label: `${S} SELECTOR`, x: cx(230), y: 395, orient: 'v', part: 'da42sys-fuel-selector', active: (c) => P(c, n).src > 0,
      control: { key: `fuelSel${n}`, type: 'cycle', values: POSITIONS } },
    { id: `cool${n}`, kind: 'box', label: 'COOLER', x: bx(20, 90), y: 230, w: 90, h: 46, part: 'da42sys-fuel-return', active: (c) => P(c, n).flow,
      status: (c) => (P(c, n).flow ? `→ ${side(P(c, n).src)} TANK` : '') },
    { id: `tank${n}`, kind: 'tank', label: `${L ? 'LEFT' : 'RIGHT'} MAIN TANK`, sub: `${MAIN_USABLE} GAL USABLE`, x: bx(120, 330), y: 505, w: 330, h: 105, part: 'da42sys-fuel-tanks',
      active: (c) => F(c).drawn[n - 1], status: (c) => (F(c).low[n - 1] ? 'FUEL LOW' : '') },
    { id: `qty${n}`, kind: 'box', label: 'CONTENTS', x: bx(135, 160), y: 532, w: 160, h: 34, part: 'da42sys-fuel-tanks', active: (c) => F(c).qty[n - 1] > 0.05,
      status: (c) => `${fmt1(F(c).qty[n - 1])} GAL` },
    { id: `aLow${n}`, kind: 'annun', label: `${S} FUEL LOW`, x: L ? 360 : 505, y: 24, w: 135, h: 26, part: 'da42sys-fuel-tanks', active: (c) => F(c).low[n - 1] && c.elec?.pfd },
    { id: `aPr${n}`, kind: 'annun', label: `${S} FUEL PRES`, x: L ? 360 : 505, y: 56, w: 135, h: 26, part: 'da42sys-fuel-pumps', active: (c) => P(c, n).pressLow && c.elec?.pfd },
    { id: `aAux${n}`, kind: 'annun', label: `${S} AUX FUEL E`, x: L ? 360 : 505, y: 88, w: 135, h: 26, part: 'da42sys-fuel-aux', active: (c) => P(c, n).auxEmpty && c.elec?.pfd },
  ];
}

function sideLines(n) {
  const L = n === 1;
  const X = (x) => (L ? x : 1000 - x);
  const p = (pts) => pts.map(([x, y]) => [X(x), y]);
  return [
    { pts: p([[230, 100], [230, 78]]), live: (c) => P(c, n).flow },
    { pts: p([[230, 168], [230, 146]]), live: (c) => P(c, n).flow },
    { pts: p([[175, 240], [175, 218], [230, 218], [230, 202]]), live: (c) => P(c, n).mainPump && P(c, n).avail },
    { pts: p([[285, 240], [285, 218], [230, 218], [230, 202]]), live: (c) => P(c, n).auxPump && P(c, n).avail },
    { pts: p([[230, 375], [230, 262]]), live: (c) => P(c, n).avail },
    { pts: p([[230, 262], [197, 262]]), live: (c) => P(c, n).avail && P(c, n).mainPump },
    { pts: p([[230, 262], [263, 262]]), live: (c) => P(c, n).avail && P(c, n).auxPump },
    // return: rail -> fuel cooler -> selector (which sends it back to the tank being used)
    { pts: p([[120, 51], [65, 51], [65, 230]]), live: (c) => P(c, n).flow },
    { pts: p([[65, 276], [65, 395], [210, 395]]), live: (c) => P(c, n).flow },
    // auxiliary transfer into the main tank
    { pts: p([[420, 224], [420, 242]]), live: (c) => P(c, n).xfer },
    { pts: p([[440, 262], [465, 262], [465, 520], [450, 520]]), live: (c) => P(c, n).xfer },
  ];
}

meta.schematics.push({
  id: 'da42-fuel', category: 'da42sys-fuel', title: 'Fuel', color: 'fuel',
  intro: 'Each engine normally feeds from its own wing tank; CROSSFEED lets it draw from the opposite tank. Electric pumps lift fuel through the filter to the engine-driven high-pressure pump and common rail; unused fuel returns through the cooler. Quantities burn down about 20 times faster than real. Click selectors and pumps.',
  nodes: [
    ...sideNodes(1), ...sideNodes(2),
    { id: 'auxFit', kind: 'box', label: 'AUX TANKS', x: 405, y: 120, w: 190, h: 30, part: 'da42sys-fuel-aux', active: (c) => F(c).fitted, control: { key: 'fuel.auxFitted', type: 'toggle', on: 'FITTED', off: 'NOT FITTED' } },
    { id: 'refuel', kind: 'box', label: 'REFUEL', x: 460, y: 568, w: 80, h: 30, part: 'da42sys-fuel-tanks', active: () => false, control: { key: 'act.fuel.refuel', type: 'action' } },
  ],
  lines: [
    ...sideLines(1), ...sideLines(2),
    // L selector: own tank (ON) or the right tank (CROSSFEED)
    { pts: [[230, 505], [230, 470]], live: (c) => P(c, 1).src === 1 && P(c, 1).avail },
    { pts: [[670, 505], [670, 470], [230, 470]], live: (c) => P(c, 1).src === 2 && P(c, 1).avail },
    { pts: [[230, 470], [230, 415]], live: (c) => P(c, 1).avail },
    // R selector: own tank (ON) or the left tank (CROSSFEED)
    { pts: [[770, 505], [770, 486]], live: (c) => P(c, 2).src === 2 && P(c, 2).avail },
    { pts: [[330, 505], [330, 486], [770, 486]], live: (c) => P(c, 2).src === 1 && P(c, 2).avail },
    { pts: [[770, 486], [770, 415]], live: (c) => P(c, 2).avail },
  ],
});

meta.parts.push(
  { id: 'da42sys-fuel-tanks', category: 'da42sys-fuel', name: 'Main Wing Tanks', where: 'Outer wings · three connected aluminium chambers per side',
    what: 'Each wing holds a main tank of about 26 US gal, 25 US gal usable (standard tanks). Each engine normally burns fuel from its own wing.',
    how: 'The tank chambers are connected, with the feed taken from the lowest point. A low-level sensor gives the FUEL LOW caution with roughly 3 to 5 US gal left. Quantity, fuel flow and fuel temperature show on the G1000 engine page.',
    notes: [
      'Fuel: jet fuel (Jet A-1, Jet A, JP-8 and the other grades the AFM lists). Diesel to EN 590 is approved only with the relevant design change and AFM limitations. Avgas must never be used in the AE300.',
      'Here the quantities burn down about 20 times faster than in reality. Use REFUEL on the ground to fill up.',
      'Longer-range aircraft may have larger wing tanks; check your AFM and weight and balance.',
    ],
    tryIt: [{ label: 'Refuel', set: { 'act.fuel.refuel': true } }] },
  { id: 'da42sys-fuel-selector', category: 'da42sys-fuel', name: 'Fuel Selectors (ON · CROSSFEED · OFF)', where: 'Centre console, behind the power levers · one per engine',
    what: 'One selector per engine. ON feeds the engine from its own wing, CROSSFEED from the opposite wing, OFF shuts its supply.',
    how: 'The selector switches the supply and the return together, so the unused fuel goes back to the tank the engine is drawing from. Crossfeed is used to balance fuel or reach the other tank with one engine inoperative.',
    notes: [
      'Never select both selectors to CROSSFEED, and never take off with a selector in CROSSFEED.',
      'Shut an engine down with its ENGINE MASTER, not with the fuel selector (that can damage the high-pressure pump). OFF is for emergencies such as a fire, and for a dead engine once secured, per the AFM.',
      'With one engine inoperative its selector goes OFF, and the live engine can crossfeed from the dead engine\'s wing.',
    ],
    tryIt: [{ label: 'L to CROSSFEED', set: { fuelSel1: 'CROSSFEED' } }, { label: 'L back ON', set: { fuelSel1: 'ON' } }] },
  { id: 'da42sys-fuel-pumps', category: 'da42sys-fuel', name: 'Electric Fuel Pumps', where: 'In each nacelle · FUEL PUMP switches on the lower panel',
    what: 'Two electric low-pressure pumps per engine supply the engine-driven high-pressure pump. One normally runs whenever its ENGINE MASTER is on; the FUEL PUMP switch adds the second.',
    how: 'Both run for takeoff and landing, and after a fuel pressure problem, with the FUEL PUMP switch ON. They are powered from that engine\'s ECU bus, so they keep running even if the aircraft main buses fail.',
    notes: [
      'In this model, a failed main pump (fail.fuelpump.l / .r) gives the red FUEL PRES warning until the FUEL PUMP switch is turned ON. With no pump running at all, the engine stops about 8 seconds later (simplified).',
      'Caution names are representative of the G1000 alerting; use the AFM list for your aircraft.',
    ],
    tryIt: [{ label: 'L FUEL PUMP', toggle: 'fuelPump1' }] },
  { id: 'da42sys-fuel-filter', category: 'da42sys-fuel', name: 'Fuel Filters', where: 'Rear of each nacelle (with a drain), plus a fine filter on the engine',
    what: 'A filter with a sediment bowl in each nacelle catches water and dirt; a fine filter protects the high-pressure pump and injectors.',
    how: 'Fuel from the selector passes the filters before reaching the high-pressure pump. The nacelle filter has a drain for the preflight water check.',
    notes: ['Jet fuel holds water in suspension longer than avgas: let it settle before draining.'] },
  { id: 'da42sys-fuel-rail', category: 'da42sys-fuel', name: 'High-Pressure Pump & Common Rail', where: 'On each AE300 engine',
    what: 'An engine-driven high-pressure pump raises the fuel to injection pressure and stores it in the common rail, from which the ECU-controlled injectors spray it into each cylinder.',
    how: 'The ECU sets injection timing and quantity from the power lever and sensor inputs. A pressure regulating valve at the end of the rail sends fuel it does not need back to the return line.',
    notes: ['Fuel temperature has upper and lower limits in the AFM (the EIS shows FUEL TEMP).', 'The high-pressure pump depends on a steady low-pressure supply from the electric pumps.'] },
  { id: 'da42sys-fuel-return', category: 'da42sys-fuel', name: 'Fuel Return & Fuel Cooler', where: 'Return line from each engine',
    what: 'The common rail circulates more fuel than the engine burns. The surplus, warmed by the high-pressure pump, flows back through a fuel cooler to the wing tank.',
    how: 'The return goes through the fuel selector, so it reaches the tank the engine is drawing from (the opposite tank in CROSSFEED).',
    notes: ['Hot fuel coming back raises the tank temperature in a long climb; watch the fuel temperature.'] },
  { id: 'da42sys-fuel-aux', category: 'da42sys-fuel', name: 'Auxiliary Tanks & Transfer Pumps (optional)', where: 'Engine nacelles, behind the engines · AUX FUEL switches',
    what: 'Optional auxiliary tanks add 13.2 US gal usable per side. The engines never feed from them directly.',
    how: 'An electric transfer pump in each nacelle moves the auxiliary fuel into its main tank once there is room. The AUX FUEL E caution shows when the pump is on and its auxiliary tank is empty.',
    notes: [
      'Transfer only when the main tank has room for the whole auxiliary load, or it will stop as the main tank fills.',
      'Toggle AUX TANKS on the schematic to see an aircraft with or without them.',
    ],
    tryIt: [{ label: 'L transfer ON', set: { 'fuel.xfer1': true } }] },
);

// ------------------------------------------------------------------ failures (Failures mode)
const FP = (c, n) => c.fuel.per[n - 1];
meta.failures = [
  {
    id: 'da42-fuelpump-l', title: 'Left fuel pressure loss (main pump failure)', system: 'da42-fuel', group: 'Fuel',
    setup: { ...IN_FLIGHT }, flags: ['fail.fuelpump.l'],
    summary: 'In cruise (fuel pumps OFF), the left main fuel pump fails. Fuel pressure drops and the red L FUEL PRES warning comes on. Here the engine stops about 8 seconds later unless you act.',
    effects: (c) => [
      eff('Left main fuel pump', FP(c, 1).mainPump),
      eff('Left fuel pump (FUEL PUMP switch)', FP(c, 1).auxPump),
      eff('Left fuel pressure', FP(c, 1).press),
      eff('Left engine running', FP(c, 1).run),
      note('Switch the left FUEL PUMP ON on the schematic, quickly: pressure comes back and the warning goes out.'),
    ],
    know: [
      'Check the fuel quantity and that the affected engine\'s fuel selector is ON, then switch that engine\'s FUEL PUMP ON.',
      'If the warning remains: that FUEL PUMP OFF and its fuel selector to CROSSFEED.',
      'If it still remains, be prepared for an engine failure.',
      'The fuel pumps need ECU bus power, so an electrical problem can also show up as a fuel pressure problem.',
      ref('L/R FUEL PRES (G1000 warning)'),
    ],
  },
  {
    id: 'da42-xfer-r', title: 'Right auxiliary fuel transfer failure', system: 'da42-fuel', group: 'Fuel',
    setup: { ...IN_FLIGHT, 'fuel.qty2': 15, 'fuel.xfer2': true }, flags: ['fail.xfer.r'],
    summary: 'The right auxiliary fuel transfer (AUX PUMP) fails. The fuel in the right auxiliary tank can no longer reach the main tank, so it is no longer usable.',
    effects: (c) => [
      eff('Right transfer pump running', FP(c, 2).xferOn),
      eff('Fuel moving into the right main tank', FP(c, 2).xfer),
      note(`Right auxiliary tank: ${fmt1(c.fuel.aux[1])} US gal stranded · right main tank: ${fmt1(c.fuel.qty[1])} US gal`),
      eff('Right engine fed (from its main tank)', FP(c, 2).flow),
    ],
    know: [
      'Both AUX PUMPS OFF, check the fuel pumps OFF and check the fuel quantities.',
      'Use crossfeed to keep the main tanks within about 1 US gal of each other, then switch the remaining AUX PUMP back ON and keep balancing with crossfeed.',
      'Amend the flight plan for the reduced amount of usable fuel.',
      'The engines never feed from the auxiliary tanks directly: their fuel must be transferred into the main tanks first.',
      ref('L/R auxiliary fuel transfer fail (abnormal)'),
    ],
  },
];

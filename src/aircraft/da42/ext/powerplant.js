// DA42 NG powerplant and FADEC (Austro AE300 / E4): per engine the power lever and ENGINE MASTER,
// ECU A / ECU B with the VOTER, common-rail injection, turbocharger, reduction gearbox, the
// ECU-controlled propeller governor with the feathering / unfeathering accumulator, and the oil and
// coolant loops. Temperatures and speeds come from the cockpit extension's smoothed engine model.
// Simplified study model: control logic follows the published descriptions, numbers are representative.
import { SIDES, side, sideName, fk, mx, stopEngine, thousands, eff, note, IN_FLIGHT, ref } from './common.js';

const GEAR_RATIO = 1.69; // crankshaft : propeller
const COOL_WARN = 105; // °C, coolant temperature warning (representative of the AE300 limit)
const LEVER_STEPS = [0, 0.5, 0.92, 1];

export const meta = {
  categories: [{ id: 'da42sys-power', label: 'Powerplant & FADEC' }],
  labels: {
    'pp.ecuAL': ['L ECU A FAIL', 'amber'], 'pp.ecuBL': ['L ECU B FAIL', 'amber'],
    'pp.ecuAR': ['R ECU A FAIL', 'amber'], 'pp.ecuBR': ['R ECU B FAIL', 'amber'],
    'pp.coolL': ['L ENG TEMP', 'red'], 'pp.coolR': ['R ENG TEMP', 'red'],
    'pp.coolLvlL': ['L COOL LVL', 'amber'], 'pp.coolLvlR': ['R COOL LVL', 'amber'],
    'pp.oilL': ['L OIL PRES', 'red'], 'pp.oilR': ['R OIL PRES', 'red'],
  },
  normal: {
    engMaster1: true, engMaster2: true, voter1: 'AUTO', voter2: 'AUTO', power1: 0.75, power2: 0.75,
    'fail.engine.l': false, 'fail.engine.r': false, 'fail.ecuA.l': false, 'fail.ecuA.r': false,
    'fail.ecuB.l': false, 'fail.ecuB.r': false, 'fail.oil.l': false, 'fail.oil.r': false,
    'fail.coolant.l': false, 'fail.coolant.r': false,
  },
  scenario: [
    { label: 'Engines', key: 'engines', options: [{ value: false, label: 'Off' }, { value: true, label: 'Running' }] },
    { label: 'Power', key: 'powerBoth', options: [{ value: 0, label: 'Idle' }, { value: 0.75, label: '75 %' }, { value: 1, label: '100 %' }] },
  ],
  schematics: [],
  parts: [],
};

export function create(ctx) {
  const hot = [0, 0]; // extra coolant temperature after a coolant loss
  const acc = [true, true]; // unfeathering accumulator charged
  const bad = [0, 0]; // time with no controlling ECU / engine failed
  let lastRun = [false, false];
  const toldB = [false, false]; // "switched to ECU B" message given

  function model(S) {
    const el = ctx.elec(S);
    const rd = ctx.readings();
    const engines = SIDES.map((n) => {
      const on = !!(S[`engMaster${n}`] || S[`eng${n}`]);
      const busA = el.ecuBus[n - 1];
      const busB = busA || el.ecuBus[2 - n]; // ECU B can also draw on the opposite ECU bus
      const ecuPow = { A: on && busA, B: on && busB };
      const okA = !S[fk('ecuA', n)], okB = !S[fk('ecuB', n)];
      const voter = S[`voter${n}`];
      let active = null;
      if (voter === 'ECU A') active = okA && ecuPow.A ? 'A' : null;
      else if (voter === 'ECU B') active = okB && ecuPow.B ? 'B' : null;
      else active = okA && ecuPow.A ? 'A' : okB && ecuPow.B ? 'B' : null;
      const t = rd.test[n - 1];
      const testing = t > 0;
      if (testing && voter === 'AUTO' && okA && okB && ecuPow.A && ecuPow.B) active = Math.floor((4 - t) * 1.2) % 2 ? 'A' : 'B';
      const e = rd.eng[n - 1];
      const run = !!S[`eng${n}`];
      const feather = !!S[`feather${n}`];
      const oilP = S[fk('oil', n)] ? 0 : e.oilP;
      const cool = e.cool + hot[n - 1];
      const propRpm = e.rpm;
      const prop = feather ? 'FEATHERED' : run ? 'GOVERNING' : S.onGround ? 'START LOCK' : 'WINDMILLING';
      return {
        n, on, run, feather, voter, active, testing, ecuPow, okA, okB,
        failed: !!S[fk('engine', n)],
        load: e.load, propRpm, crankRpm: propRpm * GEAR_RATIO, oilP, oilT: e.oilT, cool, gbox: e.gbox,
        thermostatOpen: cool > 80, prop, accCharged: acc[n - 1], accValveOpen: on,
        ecuAFail: on && !okA, ecuBFail: on && !okB, coolHot: on && cool > COOL_WARN, coolLvl: on && !!S[fk('coolant', n)], oilLow: on && oilP < 1.0,
      };
    });
    return { engines };
  }

  // can engine n run (or be started) as far as the FADEC is concerned?
  const blocker = (S, n) => {
    if (S[fk('engine', n)]) return `The ${sideName(n)} engine has failed (simulated failure): it can't be restarted.`;
    const m = model({ ...S, [`engMaster${n}`]: true }).engines[n - 1];
    if (!m.active) {
      if (!m.ecuPow.A && !m.ecuPow.B) return `No power for the ${sideName(n)} ECUs: no alternator, main bus or ECU backup battery supply.`;
      return `No healthy ECU available for the ${sideName(n)} engine with the VOTER in ${S[`voter${n}`]}.`;
    }
    return null;
  };

  const ext = {
    id: 'powerplant',
    model,
    state: {
      'fail.engine.l': false, 'fail.engine.r': false, 'fail.ecuA.l': false, 'fail.ecuA.r': false,
      'fail.ecuB.l': false, 'fail.ecuB.r': false, 'fail.oil.l': false, 'fail.oil.r': false,
      'fail.coolant.l': false, 'fail.coolant.r': false,
    },
    get(key, api) {
      if (key === 'powerBoth') return api.state.power1 === api.state.power2 ? api.state.power1 : undefined;
      return undefined;
    },
    set(key, value, api) {
      const S = api.state;
      const ps = /^powerStep([12])$/.exec(key);
      if (ps) {
        const k = `power${ps[1]}`;
        const next = LEVER_STEPS.find((v) => v > (S[k] || 0) + 0.01);
        S[k] = next ?? 0;
        return { ok: true };
      }
      if (key === 'powerBoth') {
        const v = Math.max(0, Math.min(1, Number(value) || 0));
        S.power1 = v; S.power2 = v;
        return { ok: true };
      }
      let m = /^(eng|start)([12])$/.exec(key);
      if (m && (m[1] === 'start' || value) && !S[`eng${m[2]}`]) {
        const why = blocker(S, Number(m[2]));
        if (why) return api.deny(why);
      }
      if (key === 'engines' && value) {
        for (const n of SIDES) { if (!S[`eng${n}`]) { const why = blocker(S, n); if (why) return api.deny(why); } }
      }
      m = /^eng([12])$/.exec(key);
      if (m && value && !S[key] && !S.onGround && S[`feather${m[1]}`]) {
        const n = Number(m[1]);
        if (acc[n - 1]) acc[n - 1] = false; // the accumulator charge drives the blades out of feather
      }
      return undefined;
    },
    update(dt, api) {
      const S = api.state;
      const mm = model(S);
      for (const n of SIDES) {
        const e = mm.engines[n - 1];
        // coolant loss: temperature climbs while the engine runs
        hot[n - 1] = S[fk('coolant', n)] && e.run ? Math.min(60, hot[n - 1] + 4 * dt) : Math.max(0, hot[n - 1] - 2 * dt);
        // the accumulator recharges from engine oil pressure while running with the ENGINE MASTER on
        if (e.run && e.oilP > 1.5 && S[`engMaster${n}`]) acc[n - 1] = true;
        bad[n - 1] = e.run && (!e.active || e.failed) ? bad[n - 1] + dt : 0;
        if (bad[n - 1] > 0.6) {
          bad[n - 1] = 0;
          stopEngine(api, n, e.failed
            ? `${side(n)} engine failure. In flight: identify, verify and secure it with the ENGINE MASTER (the propeller feathers), fuel selector OFF, per the AFM.`
            : `${side(n)} engine stopped: no ECU is left controlling it (${!e.ecuPow.A && !e.ecuPow.B ? 'no ECU power' : 'ECUs failed or the VOTER forces a failed ECU'}).`);
        }
        if (e.active === 'B' && lastRun[n - 1] && S[fk('ecuA', n)] && e.voter === 'AUTO' && !e.testing && !toldB[n - 1]) {
          toldB[n - 1] = true;
          api.emit({ type: 'info', message: `${side(n)} ECU A failed: the FADEC switched to ECU B automatically. ${side(n)} ECU A FAIL caution. The engine keeps running; follow the AFM.` });
        }
        if (!S[fk('ecuA', n)]) toldB[n - 1] = false;
        lastRun[n - 1] = e.run;
      }
    },
    compute(S) {
      const m = model(S);
      const cas = [];
      for (const e of m.engines) if (e.coolHot) cas.push({ t: `${side(e.n)} ENG TEMP`, lvl: 'warn' });
      for (const e of m.engines) if (e.coolLvl) cas.push({ t: `${side(e.n)} COOL LVL`, lvl: 'caut' });
      for (const e of m.engines) {
        if (e.ecuAFail) cas.push({ t: `${side(e.n)} ECU A FAIL`, lvl: 'caut' });
        if (e.ecuBFail) cas.push({ t: `${side(e.n)} ECU B FAIL`, lvl: 'caut' });
      }
      return { ...m, cas };
    },
    ann(r) {
      const [L, R] = r.engines;
      return { 'pp.ecuAL': L.ecuAFail, 'pp.ecuBL': L.ecuBFail, 'pp.ecuAR': R.ecuAFail, 'pp.ecuBR': R.ecuBFail, 'pp.coolL': L.coolHot, 'pp.coolR': R.coolHot, 'pp.oilL': L.oilLow, 'pp.oilR': R.oilLow, 'pp.coolLvlL': L.coolLvl, 'pp.coolLvlR': R.coolLvl };
    },
  };
  ctx.power = model;
  return ext;
}

// ------------------------------------------------------------------ schematic
const G = (c, n) => c.powerplant.engines[n - 1];

function ecuStat(n, w) {
  return (c) => {
    const e = G(c, n);
    if (!e.on) return 'OFF';
    if (!(w === 'A' ? e.okA : e.okB)) return 'FAILED';
    if (!e.ecuPow[w]) return 'NO POWER';
    if (e.testing && e.active !== w) return 'UNDER TEST';
    return e.active === w ? 'IN CONTROL' : 'STANDBY';
  };
}

function engineNodes(n) {
  const L = n === 1;
  const bx = (x, w) => (L ? x : mx(x, w));
  const S = side(n);
  const box = (id, label, x, y, w, h, part, active, extra = {}) => ({ id: `${id}${n}`, kind: 'box', label, x: bx(x, w), y, w, h, part, active, ...extra });
  return [
    box('master', `ENGINE MASTER ${S}`, 30, 20, 200, 40, 'da42sys-pp-ecu', (c) => G(c, n).on, { control: { key: `engMaster${n}`, type: 'toggle' } }),
    box('test', `ECU TEST ${S}`, 250, 20, 200, 40, 'da42sys-pp-test', (c) => G(c, n).testing, { control: { key: `ecuTest${n}`, type: 'action' }, status: (c) => (G(c, n).testing ? 'TESTING' : 'PRESS') }),
    box('lever', `POWER LEVER ${S}`, 30, 74, 200, 46, 'da42sys-pp-lever', (c) => G(c, n).run, { control: { key: `powerStep${n}`, type: 'action' }, status: (c) => `${Math.round((c.s[`power${n}`] || 0) * 100)} %` }),
    box('voter', `VOTER ${S}`, 250, 74, 200, 46, 'da42sys-pp-ecu', (c) => G(c, n).voter === 'AUTO' && G(c, n).on, { control: { key: `voter${n}`, type: 'cycle', values: ['AUTO', 'ECU A', 'ECU B'] } }),
    box('ecuA', 'ECU A', 30, 144, 200, 46, 'da42sys-pp-ecu', (c) => G(c, n).active === 'A', { status: ecuStat(n, 'A') }),
    box('ecuB', 'ECU B', 250, 144, 200, 46, 'da42sys-pp-ecu', (c) => G(c, n).active === 'B', { status: ecuStat(n, 'B') }),
    box('core', 'AE300 · COMMON-RAIL DIESEL', 30, 220, 420, 54, 'da42sys-pp-engine', (c) => G(c, n).run, {
      kind: 'source',
      status: (c) => { const e = G(c, n); return e.failed && !e.run ? 'FAILED' : e.run ? `LOAD ${Math.round(e.load)} % · ${thousands(e.crankRpm)} RPM` : 'STOPPED'; },
    }),
    box('turbo', 'TURBOCHARGER', 30, 300, 200, 46, 'da42sys-pp-turbo', (c) => G(c, n).run, { status: (c) => (G(c, n).run ? 'ECU BOOST CONTROL' : 'STOPPED') }),
    box('gbox', `GEARBOX ${GEAR_RATIO} : 1`, 250, 300, 200, 46, 'da42sys-pp-gearbox', (c) => G(c, n).run, { status: (c) => `${Math.round(G(c, n).gbox)} °C` }),
    box('acc', 'UNFEATHER ACCUM.', 30, 370, 200, 46, 'da42sys-pp-feather', (c) => G(c, n).accCharged && G(c, n).accValveOpen, {
      status: (c) => `${G(c, n).accCharged ? 'CHARGED' : 'EMPTY'} · VALVE ${G(c, n).accValveOpen ? 'OPEN' : 'SHUT'}`,
    }),
    box('gov', 'PROP GOVERNOR', 250, 370, 200, 46, 'da42sys-pp-governor', (c) => G(c, n).run && !G(c, n).feather, {
      status: (c) => { const e = G(c, n); return e.run ? 'CONSTANT SPEED' : e.feather ? 'OIL DRAINED' : 'NO OIL PRESSURE'; },
    }),
    box('oil', 'OIL SYSTEM', 30, 440, 200, 46, 'da42sys-pp-oil', (c) => G(c, n).oilP > 0.5, { status: (c) => { const e = G(c, n); return `${e.oilP.toFixed(1)} BAR · ${Math.round(e.oilT)} °C`; } }),
    box('prop', 'PROPELLER', 250, 440, 200, 46, 'da42sys-pp-feather', (c) => G(c, n).run, {
      status: (c) => { const e = G(c, n); return e.prop === 'GOVERNING' ? `${thousands(e.propRpm)} RPM` : e.prop === 'START LOCK' ? 'ON START LOCKS' : e.prop; },
    }),
    box('cool', 'COOLANT SYSTEM', 30, 510, 200, 46, 'da42sys-pp-coolant', (c) => G(c, n).run, { status: (c) => { const e = G(c, n); return `${Math.round(e.cool)} °C · ${e.thermostatOpen ? 'RADIATOR' : 'BYPASS'}`; } }),
    box('fuel', 'FUEL SUPPLY', 250, 510, 200, 46, 'da42sys-fuel-rail', (c) => !!c.fuel?.per[n - 1].flow, {
      status: (c) => { const p = c.fuel?.per[n - 1]; if (!p) return ''; return p.flow ? `FROM ${side(p.src)} TANK` : !p.src ? 'SELECTOR OFF' : p.press ? 'AVAILABLE' : 'NO PRESSURE'; },
    }),
    { id: `aA${n}`, kind: 'annun', label: `${S} ECU A FAIL`, x: bx(30, 200), y: 572, w: 200, h: 24, part: 'da42sys-pp-ecu', active: (c) => G(c, n).ecuAFail && c.elec?.pfd },
    { id: `aB${n}`, kind: 'annun', label: `${S} ECU B FAIL`, x: bx(250, 200), y: 572, w: 200, h: 24, part: 'da42sys-pp-ecu', active: (c) => G(c, n).ecuBFail && c.elec?.pfd },
    { id: `aO${n}`, kind: 'annun', label: `${S} OIL PRES`, x: bx(30, 200), y: 604, w: 200, h: 24, part: 'da42sys-pp-oil', active: (c) => G(c, n).on && G(c, n).oilP < 1 && c.elec?.pfd },
    { id: `aC${n}`, kind: 'annun', label: `${S} ENG TEMP`, x: bx(250, 200), y: 604, w: 200, h: 24, part: 'da42sys-pp-coolant', active: (c) => G(c, n).coolHot && c.elec?.pfd },
  ];
}

function engineLines(n) {
  const X = (x) => (n === 1 ? x : 1000 - x);
  const p = (pts) => pts.map(([x, y]) => [X(x), y]);
  return [
    { pts: p([[130, 120], [130, 132]]), live: (c) => !!G(c, n).active },
    { pts: p([[130, 132], [130, 144]]), live: (c) => G(c, n).active === 'A' },
    { pts: p([[130, 132], [350, 132], [350, 144]]), live: (c) => G(c, n).active === 'B' },
    { pts: p([[130, 190], [130, 220]]), live: (c) => G(c, n).active === 'A' },
    { pts: p([[350, 190], [350, 220]]), live: (c) => G(c, n).active === 'B' },
    // exhaust drives the turbine; compressed air back to the intake (through the intercooler)
    { pts: p([[170, 274], [170, 300]]), live: (c) => G(c, n).run },
    { pts: p([[90, 300], [90, 274]]), live: (c) => G(c, n).run },
    { pts: p([[350, 274], [350, 300]]), live: (c) => G(c, n).run },
    { pts: p([[350, 346], [350, 370]]), live: (c) => G(c, n).run },
    { pts: p([[350, 416], [350, 440]]), live: (c) => G(c, n).run && !G(c, n).feather },
    { pts: p([[230, 393], [250, 393]]), live: (c) => G(c, n).accCharged && G(c, n).accValveOpen },
    { pts: p([[230, 455], [240, 455], [240, 405], [250, 405]]), live: (c) => G(c, n).oilP > 0.5 },
    { pts: p([[30, 463], [20, 463], [20, 247], [30, 247]]), live: (c) => G(c, n).oilP > 0.5 },
    { pts: p([[30, 533], [8, 533], [8, 240], [30, 240]]), live: (c) => G(c, n).run },
    { pts: p([[450, 533], [470, 533], [470, 247], [450, 247]]), live: (c) => !!c.fuel?.per[n - 1].flow },
  ];
}

meta.schematics.push({
  id: 'da42-power', category: 'da42sys-power', title: 'Powerplant', color: 'oxy',
  intro: 'One power lever per engine: the active ECU (A normally, B as backup, chosen by the VOTER) sets injection, boost and propeller speed. The propeller feathers when the ENGINE MASTER is switched off in flight. Click the masters, levers, voters and ECU TEST.',
  nodes: [...engineNodes(1), ...engineNodes(2)],
  lines: [...engineLines(1), ...engineLines(2)],
});

meta.parts.push(
  { id: 'da42sys-pp-engine', category: 'da42sys-power', name: 'AE300 Engine Core & Common-Rail Injection', where: 'Front of each nacelle',
    what: 'A 2.0-litre four-cylinder turbocharged diesel with common-rail direct injection, 168 hp for takeoff.',
    how: 'The ECU meters fuel from the common rail through electronically controlled injectors, using the power lever position and sensors for air pressure and temperature, coolant temperature and engine speed. Glow plugs pre-heat the cylinders for the start.',
    notes: ['LOAD % on the EIS is the power the FADEC is delivering; 100 % for takeoff (5 min) and 92 % maximum continuous.', 'Crankshaft speed is about 1.69 times propeller speed.'] },
  { id: 'da42sys-pp-lever', category: 'da42sys-power', name: 'Power Lever', where: 'Centre console',
    what: 'The only engine control in the cockpit: no mixture or propeller lever.',
    how: 'Each lever sends its position to both ECUs (a sensor per ECU). The ECU turns it into a load demand and sets fuel, boost and propeller speed together.',
    notes: ['Click the schematic lever to step it through 50 %, 92 % (max continuous), 100 % and back to idle.', 'A power lever below about 20 % with the gear up sounds the gear warning.'] },
  { id: 'da42sys-pp-ecu', category: 'da42sys-power', name: 'FADEC: ECU A, ECU B & VOTER', where: 'Engine compartment · VOTER and ENGINE MASTER switches on the lower panel',
    what: 'Each engine has two complete engine control units. ECU A normally controls the engine; ECU B is a hot standby.',
    how: 'With the VOTER in AUTO the FADEC switches to ECU B automatically if ECU A fails, and the ECU A FAIL caution comes on. ECU A / ECU B positions force one unit and are only used in the AFM procedures. The ENGINE MASTER powers the ECUs; switching it off stops the engine.',
    notes: [
      'A failure of both ECUs (or of their power supply) stops the engine.',
      'Fail flags in this model: fail.ecuA.l / .r and fail.ecuB.l / .r. Forcing the VOTER onto a failed ECU stops the engine.',
    ],
    tryIt: [{ label: 'L VOTER ECU B', set: { voter1: 'ECU B' } }, { label: 'L VOTER AUTO', set: { voter1: 'AUTO' } }] },
  { id: 'da42sys-pp-test', category: 'da42sys-power', name: 'ECU Test', where: 'ECU TEST buttons on the lower panel',
    what: 'A ground check during the run-up proving that both ECUs can run the engine and that the switch-over works.',
    how: 'With the engine at idle, press and hold ECU TEST: the FADEC runs a sequence that hands control from ECU A to ECU B and back while cycling the propeller. The ECU caution messages flash and RPM changes; the engine must keep running smoothly.',
    notes: ['Here the test runs for a few seconds after one click (engine running, power lever at idle, on the ground).', 'In flight the ECU test button is only used as the AFM describes.'],
    tryIt: [{ label: 'Start L', set: { engMaster1: true, eng1: true } }, { label: 'ECU test L', set: { ecuTest1: true } }] },
  { id: 'da42sys-pp-turbo', category: 'da42sys-power', name: 'Turbocharger & Intercooler', where: 'Each engine, exhaust side',
    what: 'An exhaust-driven turbocharger keeps the engine\'s power up with altitude; an intercooler cools the charge air.',
    how: 'The ECU controls boost through the wastegate actuator, so the pilot never manages manifold pressure.',
    notes: ['Above the critical altitude available power falls off gradually.'] },
  { id: 'da42sys-pp-gearbox', category: 'da42sys-power', name: 'Reduction Gearbox', where: 'Between engine and propeller',
    what: 'Reduces crankshaft speed to propeller speed (about 1.69 : 1) and carries the propeller governor drive.',
    how: 'It has its own oil and a temperature indication (GEARBOX TEMP on the EIS). A torsional damper smooths the diesel\'s power pulses.',
    notes: ['Gearbox oil level is part of the preflight inspection.'] },
  { id: 'da42sys-pp-governor', category: 'da42sys-power', name: 'Propeller Governor (ECU-controlled)', where: 'On the gearbox',
    what: 'A hydraulic governor that sets propeller blade angle with engine oil pressure, commanded electrically by the active ECU.',
    how: 'The ECU picks the target propeller speed from the power demand and drives the governor\'s actuator. Oil pressure moves the blades toward fine pitch; springs and counterweights move them toward feather when oil pressure goes away.',
    notes: ['This is why there is no propeller lever.'] },
  { id: 'da42sys-pp-feather', category: 'da42sys-power', name: 'Propeller, Feathering & Unfeathering Accumulator', where: 'Front of each nacelle',
    what: 'A three-blade constant-speed feathering MT propeller with an oil accumulator for feathering and unfeathering.',
    how: 'Switching the ENGINE MASTER off in flight shuts the accumulator valve (holding its oil charge) and lets the propeller oil drain, so the blades feather. Centrifugal start latches engage below about 1,300 propeller rpm, so the shutdown has to happen above that speed for the blades to feather. On a restart, the stored oil drives the blades out of feather to help the windmilling start.',
    notes: [
      'On the ground the start latches hold the blades near fine pitch (about 15°) as the engine stops, ready for the next start.',
      'The accumulator recharges from engine oil pressure once the engine runs again.',
    ],
    tryIt: [{ label: 'Fly, shut down left', set: { onGround: false, gearLever: 'UP', engMaster1: false } }, { label: 'Restart left', set: { engMaster1: true, start1: true } }] },
  { id: 'da42sys-pp-oil', category: 'da42sys-power', name: 'Oil System', where: 'Engine sump, oil cooler and filter',
    what: 'Engine oil lubricates and cools the engine, and also feeds the propeller governor.',
    how: 'An engine-driven pump circulates oil from the sump through the filter and the oil cooler. OIL PRES (warning) shows when pressure is low with the ENGINE MASTER on.',
    notes: ['Oil pressure loss (fail.oil.l / .r) means losing the engine and the propeller control: follow the AFM.'] },
  { id: 'da42sys-pp-coolant', category: 'da42sys-power', name: 'Coolant System', where: 'Radiator in the lower nacelle · expansion tank',
    what: 'The AE300 is liquid-cooled. An engine-driven pump circulates coolant through the engine, the radiator and the cabin heat exchanger.',
    how: 'A thermostat sends cold coolant through a bypass back to the pump so the engine warms quickly, and through the radiator once it is hot. A coolant loss first shows the COOL LVL caution; above 105 °C the red ENG TEMP warning comes on (AFM).',
    notes: ['A coolant loss (fail.coolant.l / .r) shows as a rising coolant temperature and then the warning.', 'The same coolant heats the cabin and defrost air: see the Environment tab.'] },
);

// ------------------------------------------------------------------ failures (Failures mode)
const P = (c, n) => c.powerplant.engines[n - 1];
meta.failures = [
  {
    id: 'da42-eng-l-takeoff', title: 'Left engine failure after takeoff', system: 'da42-power', group: 'Powerplant',
    setup: { ...IN_FLIGHT, gearLever: 'DN', flapLever: 'APP', powerBoth: 1 }, flags: ['fail.engine.l'],
    summary: 'Shortly after takeoff, gear still down and flaps APP, the left engine fails. It stops and its propeller feathers.',
    effects: (c) => [
      eff('Left engine running', P(c, 1).run),
      eff('Left propeller feathered (less drag)', P(c, 1).feather),
      eff('Right engine running', P(c, 2).run),
      eff('Left alternator', c.elec.altGen[0]),
      eff('Both main buses powered (right alternator feeds both)', c.elec.mainPow[0] && c.elec.mainPow[1]),
      note('Run the clean-up on the scenario bar: gear UP, flaps UP. The Electrical schematic shows the right alternator carrying the whole load.'),
    ],
    know: [
      'Below VMCA (76 KIAS, the red line) regain control first. Above it: power up to MAX and keep at least the blue line (VYSE 85 KIAS).',
      'Clean up: landing gear UP, flaps UP.',
      'Identify and verify by reducing the power lever of the suspected engine; when confirmed, that ENGINE MASTER OFF (the propeller feathers).',
      'Above a safe altitude: live engine up to maximum continuous power, then the dead engine\'s alternator, fuel pump and fuel selector OFF.',
      'Before lift-off it is a rejected takeoff instead: power OFF, brakes, inform ATC, and if necessary engine masters, fuel selectors and electric master OFF.',
      ref('Engine failure during flight and engine shutdown'),
    ],
  },
  {
    id: 'da42-ecua-l', title: 'Left ECU A failure (automatic switch to ECU B)', system: 'da42-power', group: 'Powerplant',
    setup: { ...IN_FLIGHT }, flags: ['fail.ecuA.l'],
    summary: 'ECU A of the left engine fails. With the VOTER in AUTO, the FADEC hands control to ECU B and the engine keeps running. L ECU A FAIL caution.',
    effects: (c) => [
      eff('Left ECU A', P(c, 1).okA),
      eff(`Left engine controlled by ECU ${P(c, 1).active || '-'}`, !!P(c, 1).active),
      eff('Left engine running', P(c, 1).run),
      eff('Right engine (unaffected)', P(c, 2).run),
      note('Try the left VOTER switch: forcing ECU A stops the engine; ECU B or AUTO keeps it running. Here the failure stays until you clear it in this panel.'),
    ],
    know: [
      'The switch to the other ECU is automatic: no immediate action is needed to keep the engine running.',
      'In flight: alternate air OPEN, both fuel pumps ON, circuit breakers checked (reset if necessary), VOTER checked in AUTO.',
      'If the caution stays, a clearing procedure exists: VOTER to the failed ECU, wait about 5 seconds, back to AUTO. Only at a safe altitude, at least 85 KIAS, flaps and gear up, with the other ECU caution out, and (if the one-engine climb rate is negative) with a landing site within gliding distance.',
      'Caution still on afterwards: land at the nearest suitable airfield. On the ground, a persisting ECU caution ends the flight preparation.',
      ref('L/R ECU A or B FAIL (abnormal)'),
    ],
  },
  {
    id: 'da42-ecuab-r', title: 'Right engine: both ECUs fail', system: 'da42-power', group: 'Powerplant',
    setup: { ...IN_FLIGHT }, flags: ['fail.ecuA.r', 'fail.ecuB.r'],
    summary: 'R ECU A FAIL and R ECU B FAIL come on together. In this model no ECU is left, so the engine stops and the propeller feathers.',
    effects: (c) => [
      eff('Right ECU A', P(c, 2).okA),
      eff('Right ECU B', P(c, 2).okB),
      eff('Right engine running', P(c, 2).run),
      eff('Right propeller feathered', P(c, 2).feather),
      eff('Left engine running', P(c, 1).run),
      note('A restart is refused here: there is no healthy ECU to run the engine.'),
    ],
    know: [
      'In the real aircraft, both ECU cautions at once lead to the engine troubleshooting procedure: the engine may keep running in a degraded mode, which this model doesn\'t simulate.',
      'If the load reading is unchanged but thrust is reduced and the engine runs rough: power lever to IDLE for 1 second, then slowly forward, no further than about 1975 propeller RPM (or the point where power was lost before). That gives up to about 65 % power; land at the nearest suitable airfield.',
      'Otherwise: good engine up to MAX, circuit breakers checked and reset, VOTER swapped between A and B and back to AUTO, then the fuel (pumps OFF, CROSSFEED) and alternate air OPEN steps.',
      'If the engine is still not OK, be prepared for an engine failure in flight and land as soon as possible.',
      ref('Engine troubleshooting (emergency)'),
    ],
  },
  {
    id: 'da42-oil-l', title: 'Left engine low oil pressure', system: 'da42-power', group: 'Powerplant',
    setup: { ...IN_FLIGHT }, flags: ['fail.oil.l'],
    summary: 'The left engine\'s oil pressure drops into the red range and the red L OIL PRES warning comes on. In this model the engine keeps running.',
    effects: (c) => [
      eff('Left oil pressure', P(c, 1).oilP >= 1.0),
      eff('Left engine running', P(c, 1).run),
      eff('Right oil pressure', P(c, 2).oilP >= 1.0),
      note('Cross-check oil temperature and the other engine indications: a sensor can fail too.'),
    ],
    know: [
      'Reduce power on the affected engine.',
      'Be prepared for a loss of oil and an engine failure, and land at the nearest suitable airfield.',
      'Oil also drives the propeller governor, so a real oil loss affects propeller control as well. If you secure the engine, follow the engine shutdown procedure.',
      ref('L/R OIL PRES (G1000 warning)'),
    ],
  },
  {
    id: 'da42-coolant-r', title: 'Right engine coolant loss', system: 'da42-power', group: 'Powerplant',
    setup: { ...IN_FLIGHT }, flags: ['fail.coolant.r'],
    summary: 'The right engine loses coolant. The R COOL LVL caution comes on, the temperature climbs, and above 105 °C the red R ENG TEMP warning follows.',
    effects: (c) => [
      eff(`Right coolant temperature ${Math.round(P(c, 2).cool)} °C`, !P(c, 2).coolHot),
      eff('Right coolant level', !P(c, 2).coolLvl),
      eff('Right engine running', P(c, 2).run),
      eff('Left coolant temperature normal', !P(c, 1).coolHot),
      note('Cabin heat comes from the coolant: see the Environment & Air schematic.'),
    ],
    know: [
      'With ENG TEMP, first check for the COOL LVL caution. With COOL LVL on: reduce power on that engine, expect a loss of coolant and be prepared for an engine failure.',
      'With ENG TEMP but no COOL LVL, in a climb: reduce power on that engine by 10 % or more and increase airspeed by 10 KIAS or more; if it isn\'t back in the green within about 60 seconds, reduce power as far as possible and increase speed.',
      'In cruise: reduce power and increase airspeed. If the temperature doesn\'t come back, be prepared for an engine failure and land at the nearest suitable airfield.',
      'Shutting the engine down stops the rise: the warning clears as it cools.',
      ref('L/R ENG TEMP (G1000 warning) and L/R COOL LVL'),
    ],
  },
];

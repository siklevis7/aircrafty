// DA42 NG environment and air: cabin heat and defrost from heat exchangers in the engine coolant
// circuits, ram air ventilation, the alternate static source and the engine alternate air doors.
// Simplified study model: the architecture follows the published descriptions; temperatures, rates
// and the static source error are representative and sped up. Use the approved AFM for real values.
import { SIDES, clamp01 } from './common.js';

const WARM = 60; // coolant temperature (deg C) from which the heat exchanger gives useful heat

export const meta = {
  categories: [{ id: 'da42sys-env', label: 'Environment & Air' }],
  labels: { 'env.altStatic': ['ALT STATIC OPEN', 'amber'], 'env.filterIce': ['INTAKE FILTER ICING', 'amber'] },
  normal: { cabinHeat: false, defrost: false, altStatic: false, altAir1: false, altAir2: false, 'env.oat': 5, 'env.cabinT': 15, 'env.mist': 0 },
  scenario: [
    { label: 'OAT', key: 'env.oat', options: [{ value: -10, label: '-10 °C' }, { value: 5, label: '5 °C' }, { value: 20, label: '20 °C' }] },
  ],
  schematics: [],
  parts: [],
};

export function create(ctx) {
  const told = [false, false];

  function model(S) {
    const eng = ctx.power(S).engines;
    const warm = SIDES.map((n) => {
      const e = eng[n - 1];
      return e.run ? clamp01((e.cool - 40) / (WARM - 40)) : 0;
    });
    const heatAvail = Math.max(...warm);
    const heat = S.cabinHeat ? heatAvail : 0;
    const defrostFlow = S.defrost && heat > 0.2;
    const ram = !S.onGround || S.eng1 || S.eng2;
    const oat = S['env.oat'];
    const cabinT = S['env.cabinT'];
    const mist = S['env.mist'];
    const accr = S['ice.accr'] ?? 0;
    const filterIce = SIDES.map((n) => !S.onGround && !!S['ice.cond'] && accr > 0.4 && !S[`altAir${n}`] && eng[n - 1].run);
    return {
      warm, heatAvail, heat, defrostFlow, ram, oat, cabinT, mist,
      cabinTarget: oat + heat * (defrostFlow ? 20 : 28) + (S.onGround ? 3 : 0),
      cool: eng.map((e) => e.cool), run: eng.map((e) => e.run),
      altStatic: !!S.altStatic, altAir: SIDES.map((n) => !!S[`altAir${n}`]), filterIce,
      windText: mist > 0.5 ? 'MISTED · DEFROST' : mist > 0.15 ? 'MISTING' : 'CLEAR',
    };
  }

  const ext = {
    id: 'env',
    model,
    state: { 'env.oat': 5, 'env.cabinT': 15, 'env.mist': 0 },
    set(key, value, api) {
      if (key === 'altStatic' && value && !api.state.altStatic) {
        api.emit({ type: 'info', message: 'Alternate static open: the instruments now sense cabin pressure, which is slightly lower than outside. The altimeter and airspeed read a little high (here about +50 ft and +3 kt); apply the AFM correction table. Used when the static port is blocked, for example by ice.' });
      }
      const m = /^altAir([12])$/.exec(key);
      if (m && value && !api.state[key]) {
        api.emit({ type: 'info', message: `${m[1] === '1' ? 'Left' : 'Right'} alternate air open: the engine draws warm air from inside the nacelle, bypassing the intake filter. Use it if the filter ices up or gets blocked (power loss in icing), per the AFM.` });
      }
      return undefined;
    },
    update(dt, api) {
      const S = api.state;
      const m = model(S);
      S['env.cabinT'] += (m.cabinTarget - m.cabinT) * (1 - Math.exp(-0.15 * dt));
      // breath and moist air mist the cold windshield; defrost air clears it
      const cold = m.oat < 8 || S['ice.cond'];
      S['env.mist'] = clamp01(m.mist + (m.defrostFlow ? -0.15 : cold && !S.onGround ? 0.02 : -0.03) * dt);
      for (const n of SIDES) {
        if (m.filterIce[n - 1] && !told[n - 1]) {
          told[n - 1] = true;
          api.emit({ type: 'info', message: `${n === 1 ? 'Left' : 'Right'} intake filter is icing up: open that engine's alternate air, per the AFM.` });
        }
        if (!m.filterIce[n - 1]) told[n - 1] = false;
      }
    },
    compute(S) { return model(S); },
    ann(r) { return { 'env.altStatic': r.altStatic, 'env.filterIce': r.filterIce[0] || r.filterIce[1] }; },
  };
  ctx.env = model;
  return ext;
}

// ------------------------------------------------------------------ schematic
const N = (c) => c.env;
const deg = (v) => `${Math.round(v)} °C`;

meta.schematics.push({
  id: 'da42-env', category: 'da42sys-env', title: 'Environment & Air', color: 'bleed',
  intro: 'Engine coolant warms two heat exchangers; the cabin heat lever lets ram air through them to the footwells, and the defrost lever sends part of it to the windshield. Below: the static sources for the air data computer and each engine\'s alternate air door. Click the levers and valves.',
  nodes: [
    ...SIDES.map((n) => ({
      id: `cool${n}`, kind: 'source', label: `${n === 1 ? 'L' : 'R'} ENGINE COOLANT`, x: n === 1 ? 40 : 720, y: 24, w: 240, h: 50, part: 'da42sys-env-heat',
      active: (c) => N(c).run[n - 1], status: (c) => (N(c).run[n - 1] ? deg(N(c).cool[n - 1]) : 'ENGINE OFF'),
    })),
    { id: 'ram', kind: 'source', label: 'RAM AIR INLET', x: 380, y: 24, w: 240, h: 50, part: 'da42sys-env-vent', active: (c) => N(c).ram, status: (c) => `OAT ${deg(N(c).oat)}` },
    ...SIDES.map((n) => ({
      id: `hx${n}`, kind: 'box', label: `${n === 1 ? 'L' : 'R'} HEAT EXCHANGER`, x: n === 1 ? 40 : 720, y: 120, w: 240, h: 46, part: 'da42sys-env-heat',
      active: (c) => N(c).warm[n - 1] > 0.2, status: (c) => (N(c).warm[n - 1] > 0.9 ? 'HOT' : N(c).warm[n - 1] > 0.2 ? 'WARMING' : 'COLD'),
    })),
    { id: 'valve', kind: 'box', label: 'CABIN HEAT', x: 380, y: 120, w: 240, h: 46, part: 'da42sys-env-heat', active: (c) => N(c).heat > 0.2, control: { key: 'cabinHeat', type: 'toggle', on: 'OPEN', off: 'CLOSED' } },
    { id: 'foot', kind: 'box', label: 'FOOTWELL OUTLETS', x: 200, y: 220, w: 260, h: 46, part: 'da42sys-env-heat', active: (c) => N(c).heat > 0.2 },
    { id: 'defrost', kind: 'box', label: 'DEFROST', x: 540, y: 220, w: 260, h: 46, part: 'da42sys-env-defrost', active: (c) => N(c).defrostFlow, control: { key: 'defrost', type: 'toggle', on: 'OPEN', off: 'CLOSED' } },
    { id: 'cabin', kind: 'box', label: 'CABIN', x: 200, y: 300, w: 260, h: 46, part: 'da42sys-env-vent', active: (c) => N(c).heat > 0.2, status: (c) => deg(N(c).cabinT) },
    { id: 'wind', kind: 'box', label: 'WINDSHIELD', x: 540, y: 300, w: 260, h: 46, part: 'da42sys-env-defrost', active: (c) => N(c).defrostFlow, status: (c) => N(c).windText },
    { id: 'hdr', kind: 'label', label: 'STATIC SOURCES & ENGINE AIR', x: 40, y: 384 },
    { id: 'sport', kind: 'box', label: 'STATIC PORTS', x: 40, y: 400, w: 220, h: 46, part: 'da42sys-env-static', active: (c) => !N(c).altStatic, status: (c) => (N(c).altStatic ? 'NOT IN USE' : 'IN USE') },
    { id: 'alts', kind: 'box', label: 'ALTERNATE STATIC', x: 290, y: 400, w: 200, h: 46, part: 'da42sys-env-static', active: (c) => N(c).altStatic, control: { key: 'altStatic', type: 'toggle', on: 'OPEN', off: 'CLOSED' } },
    { id: 'adc', kind: 'box', label: 'AIR DATA COMPUTER', x: 520, y: 400, w: 240, h: 46, part: 'da42sys-env-static', active: () => true,
      status: (c) => (N(c).altStatic ? 'CABIN STATIC · ALT +50 FT' : 'NORMAL STATIC') },
    ...SIDES.flatMap((n) => {
      const L = n === 1;
      return [
        { id: `aa${n}`, kind: 'box', label: `${L ? 'L' : 'R'} ALTERNATE AIR`, x: L ? 40 : 760, y: 490, w: 200, h: 46, part: 'da42sys-env-altair',
          active: (c) => N(c).altAir[n - 1], control: { key: `altAir${n}`, type: 'toggle', on: 'OPEN', off: 'CLOSED' } },
        { id: `in${n}`, kind: 'box', label: `${L ? 'L' : 'R'} INTAKE FILTER`, x: L ? 270 : 530, y: 490, w: 200, h: 46, part: 'da42sys-env-altair',
          active: (c) => N(c).run[n - 1] && !N(c).filterIce[n - 1],
          status: (c) => (N(c).filterIce[n - 1] ? 'ICING' : N(c).altAir[n - 1] ? 'BYPASSED' : N(c).run[n - 1] ? 'NORMAL' : '') },
      ];
    }),
    { id: 'aStat', kind: 'annun', label: 'ALT STATIC OPEN', x: 40, y: 590, w: 200, h: 30, part: 'da42sys-env-static', active: (c) => N(c).altStatic },
    { id: 'aFilt', kind: 'annun', label: 'FILTER ICING', x: 270, y: 590, w: 200, h: 30, part: 'da42sys-env-altair', active: (c) => N(c).filterIce[0] || N(c).filterIce[1] },
  ],
  lines: [
    { pts: [[160, 74], [160, 120]], live: (c) => N(c).run[0] },
    { pts: [[840, 74], [840, 120]], live: (c) => N(c).run[1] },
    { pts: [[500, 74], [500, 120]], live: (c) => N(c).ram },
    { pts: [[280, 143], [380, 143]], live: (c) => N(c).heat > 0.2 && N(c).warm[0] > 0.2 },
    { pts: [[720, 143], [620, 143]], live: (c) => N(c).heat > 0.2 && N(c).warm[1] > 0.2 },
    { pts: [[440, 166], [440, 194], [330, 194], [330, 220]], live: (c) => N(c).heat > 0.2 },
    { pts: [[560, 166], [560, 194], [670, 194], [670, 220]], live: (c) => N(c).defrostFlow },
    { pts: [[330, 266], [330, 300]], live: (c) => N(c).heat > 0.2 },
    { pts: [[670, 266], [670, 300]], live: (c) => N(c).defrostFlow },
    { pts: [[260, 423], [290, 423]], live: (c) => !N(c).altStatic },
    { pts: [[490, 423], [520, 423]], live: () => true },
    { pts: [[240, 513], [270, 513]], live: (c) => N(c).altAir[0] },
    { pts: [[760, 513], [730, 513]], live: (c) => N(c).altAir[1] },
  ],
});

meta.parts.push(
  { id: 'da42sys-env-heat', category: 'da42sys-env', name: 'Cabin Heat', where: 'Heat exchangers in the engine coolant circuits · lever on the centre console',
    what: 'Engine coolant, kept at operating temperature by the thermostat, heats air in a heat exchanger on each side.',
    how: 'The cabin heat lever opens the valve that lets ram air through the heat exchangers to the footwell outlets. Heat is available once the coolant is warm; one running engine is enough.',
    notes: [
      `Here useful heat starts as the coolant passes about ${WARM} °C.`,
      'A coolant loss also takes away cabin heat and defrost: see the Powerplant tab.',
    ] },
  { id: 'da42sys-env-defrost', category: 'da42sys-env', name: 'Windshield Defrost', where: 'Outlets at the base of the windshield · lever on the centre console',
    what: 'Sends part of the heated air to the inside of the windshield.',
    how: 'Open it to keep the windshield clear of mist, especially in cold or humid conditions and before descending from cold altitudes into warm, moist air.',
    notes: ['In this trainer the windshield mists up in cold conditions without defrost air.'] },
  { id: 'da42sys-env-vent', category: 'da42sys-env', name: 'Ventilation & Cabin Air', where: 'Ram air inlet · adjustable vents in the cabin',
    what: 'Outside air enters through a ram air inlet and adjustable fresh air vents.',
    how: 'In flight the ram air keeps fresh air flowing; mixing in heated air controls the cabin temperature.',
    notes: ['Cabin temperatures here are representative and change faster than in reality.'] },
  { id: 'da42sys-env-static', category: 'da42sys-env', name: 'Static Sources', where: 'Static ports · alternate static valve below the instrument panel',
    what: 'The air data computer senses static pressure from the static ports, or from inside the cabin with the alternate static valve open.',
    how: 'If the static ports block (ice, water), the altimeter freezes and the airspeed reads wrong in a climb or descent. Opening the alternate static source restores the readings with a small error.',
    notes: ['Cabin pressure is slightly lower than outside, so altitude and airspeed read a little high: use the AFM correction table.', 'Here the error is shown as about +50 ft.'] },
  { id: 'da42sys-env-altair', category: 'da42sys-env', name: 'Alternate Air', where: 'Each engine nacelle · handles below the instrument panel',
    what: 'A door in each engine\'s intake that lets warm nacelle air bypass the air filter.',
    how: 'If the intake filter ices up or gets blocked, the engine loses power. Opening alternate air gives it unfiltered air from inside the nacelle.',
    notes: ['In this trainer the filters ice up when you stay in icing conditions with ice on the airframe; the trainer only flags it, without changing engine power.'] },
);

// DA42 NG ice protection (TKS-equipped aircraft): the de-icing fluid tank, filter, the two metering
// pumps (main and alternate), the proportioning units feeding the porous leading-edge panels on the
// wings, horizontal and vertical stabilizers and the propeller slinger rings, the windshield spray pump,
// plus the electric pitot heat and the ice inspection light. Simplified study model: the architecture
// follows the published descriptions; flows, endurance and accretion rates are representative and
// sped up. Use the approved AFM / supplement for the real procedures and limits.
import { clamp01, fmt1, eff, note, IN_FLIGHT, ref } from './common.js';

const TANK = 30; // litres of usable fluid (representative)
const FLOW = { NORM: 12, HIGH: 24 }; // litres per hour (about 2.5 h / 1.25 h endurance on a full tank)
const SPEED = 20; // fluid use speed-up
const LOW = 0.15 * TANK; // low-level sensor
const WIND_SHOT = 0.3; // litres per windshield spray
const MODES = ['OFF', 'NORM', 'HIGH'];

export const meta = {
  categories: [{ id: 'da42sys-ice', label: 'Ice Protection' }],
  labels: {
    'ice.lvlLo': ['DEICE LVL LO', 'amber'], 'ice.presLo': ['DEIC PRES LO', 'amber'],
    'ice.pitotFail': ['PITOT FAIL', 'amber'], 'ice.on': ['TKS ON', 'green'],
  },
  normal: {
    'ice.mode': 'OFF', 'ice.pump': 'MAIN', 'ice.fluid': TANK, 'ice.cond': false, 'ice.accr': 0, pitotHeat: true,
    'fail.tks.main': false, 'fail.pitotHeat': false,
  },
  scenario: [
    { label: 'Icing', key: 'ice.cond', options: [{ value: false, label: 'Clear' }, { value: true, label: 'In icing' }] },
    { label: 'TKS', key: 'ice.mode', options: MODES.map((m) => ({ value: m, label: m === 'OFF' ? 'Off' : m === 'NORM' ? 'Normal' : 'High' })) },
  ],
  schematics: [],
  parts: [],
};

export function create(ctx) {
  let press = 0; // proportioning unit pressure, fraction of normal
  let windT = 0; // windshield pump running time left
  let toldIce = false;

  function model(S) {
    const el = ctx.elec(S);
    const powered = !!el.mainPow[0];
    const mode = S['ice.mode'];
    const fluid = S['ice.fluid'];
    const altn = S['ice.pump'] === 'ALTN';
    const pumpOK = altn || !S['fail.tks.main'];
    const pumping = mode !== 'OFF' && powered && fluid > 0 && pumpOK;
    const flow = pumping ? FLOW[mode] : 0;
    const pitotOn = !!S.pitotHeat && powered && !S['fail.pitotHeat'];
    const accr = S['ice.accr'];
    const pfd = el.ess || powered;
    return {
      powered, mode, fluid, altn, pumpOK, pumping, flow, press, protectedOK: pumping && press > 0.6,
      endurance: flow ? fluid / flow : 0, lvlLo: pfd && fluid < LOW,
      presLo: pfd && mode !== 'OFF' && press < 0.5, windRun: windT > 0 && powered && fluid > 0,
      pitotOn, pitotFail: pfd && !!S.pitotHeat && !pitotOn, cond: !!S['ice.cond'], accr,
      iceText: accr < 0.05 ? 'NONE' : accr < 0.3 ? 'TRACE' : accr < 0.6 ? 'LIGHT' : 'MODERATE · EXIT ICING',
      light: !!S['light.ice'],
    };
  }

  const ext = {
    id: 'ice',
    model,
    state: { 'ice.mode': 'OFF', 'ice.pump': 'MAIN', 'ice.fluid': TANK, 'ice.cond': false, 'ice.accr': 0, 'fail.tks.main': false, 'fail.pitotHeat': false },
    set(key, value, api) {
      const S = api.state;
      if (key === 'ice.wind') {
        const m = model(S);
        if (!m.powered) return api.deny('The windshield spray pump needs power from the left main bus.');
        if (m.fluid <= 0) return api.deny('The TKS tank is empty: no fluid for the windshield.');
        windT = 3;
        S['ice.fluid'] = Math.max(0, m.fluid - WIND_SHOT);
        api.emit({ type: 'info', message: 'Windshield de-ice: a separate pump sprays fluid on the windshield through the spray bar while the button is held (a few seconds per press), per the supplement.' });
        return { ok: true };
      }
      if (key === 'ice.mode' && !MODES.includes(value)) return api.deny('The TKS mode switch has OFF, NORM and HIGH.');
      if (key === 'ice.mode' && value !== 'OFF' && S['ice.mode'] === 'OFF') {
        api.emit({ type: 'info', message: 'TKS on: the metering pump sends fluid to the proportioning units, which share it between the porous panels and the propeller slinger rings. Fluid takes a short while to cover the panels; turn it on before entering icing conditions.' });
      }
      return undefined;
    },
    update(dt, api) {
      const S = api.state;
      const m = model(S);
      windT = Math.max(0, windT - dt);
      press = Math.min(1, Math.max(0, press + (m.pumping ? 0.5 : -0.4) * dt));
      if (m.flow) S['ice.fluid'] = Math.max(0, S['ice.fluid'] - (m.flow / 3600) * SPEED * dt);
      let a = S['ice.accr'];
      if (m.cond && !S.onGround) a += (m.protectedOK ? -0.08 : 0.025) * dt;
      else a -= 0.04 * dt;
      S['ice.accr'] = clamp01(a);
      if (S['ice.accr'] > 0.3 && !toldIce) {
        toldIce = true;
        api.emit({ type: 'info', message: 'Ice is building on the airframe: check the leading edges with the ice light, make sure TKS is on (HIGH if needed) and leave icing conditions, per the AFM.' });
      }
      if (S['ice.accr'] < 0.05) toldIce = false;
    },
    compute(S) {
      const m = model(S);
      const cas = [];
      if (m.lvlLo) cas.push({ t: 'DEICE LVL LO', lvl: 'caut' });
      if (m.presLo) cas.push({ t: 'DEIC PRES LO', lvl: 'caut' });
      if (m.pitotFail) cas.push({ t: 'PITOT FAIL', lvl: 'caut' });
      return { ...m, cas };
    },
    ann(r) { return { 'ice.lvlLo': r.lvlLo, 'ice.presLo': r.presLo, 'ice.pitotFail': r.pitotFail, 'ice.on': r.pumping }; },
  };
  ctx.ice = model;
  return ext;
}

// ------------------------------------------------------------------ schematic
const I = (c) => c.ice;
const fed = (c) => I(c).pumping && I(c).press > 0.2;

meta.schematics.push({
  id: 'da42-ice', category: 'da42sys-ice', title: 'Ice Protection', color: 'ice',
  intro: 'TKS fluid flows from the tank through a filter to the metering pump, then to proportioning units that feed the porous leading-edge panels and the propeller slinger rings. A separate pump sprays the windshield. Pitot heat is electric. Click the switches, the windshield button or the icing conditions.',
  nodes: [
    { id: 'tank', kind: 'tank', info: true, label: 'TKS FLUID TANK', x: 40, y: 24, w: 200, h: 70, part: 'da42sys-ice-tank', active: (c) => I(c).fluid > 0,
      status: (c) => `${fmt1(I(c).fluid)} L${I(c).flow ? ` · ${fmt1(I(c).endurance)} h` : ''}` },
    { id: 'filter', kind: 'box', label: 'FILTER', x: 290, y: 36, w: 140, h: 46, part: 'da42sys-ice-tank', active: (c) => I(c).pumping || I(c).windRun },
    { id: 'meter', kind: 'box', label: 'METERING PUMPS', x: 460, y: 36, w: 200, h: 46, part: 'da42sys-ice-pumps', active: (c) => I(c).pumping,
      status: (c) => (!I(c).powered ? 'NO POWER' : !I(c).pumpOK ? 'MAIN FAILED' : I(c).pumping ? `${I(c).altn ? 'ALTN' : 'MAIN'} · ${I(c).mode}` : 'OFF') },
    { id: 'wpump', kind: 'box', label: 'WINDSHIELD PUMP', x: 810, y: 36, w: 150, h: 46, part: 'da42sys-ice-windshield', active: (c) => I(c).windRun, status: (c) => (I(c).windRun ? 'SPRAYING' : '') },
    { id: 'mode', kind: 'box', label: 'TKS MODE', x: 40, y: 170, w: 180, h: 46, part: 'da42sys-ice-pumps', active: (c) => I(c).mode !== 'OFF', control: { key: 'ice.mode', type: 'cycle', values: MODES } },
    { id: 'psel', kind: 'box', label: 'PUMP SELECT', x: 240, y: 170, w: 180, h: 46, part: 'da42sys-ice-pumps', active: (c) => I(c).altn, control: { key: 'ice.pump', type: 'cycle', values: ['MAIN', 'ALTN'] } },
    { id: 'wbtn', kind: 'box', label: 'WINDSHIELD', x: 660, y: 170, w: 180, h: 46, part: 'da42sys-ice-windshield', active: (c) => I(c).windRun, control: { key: 'ice.wind', type: 'action' }, status: () => 'PRESS' },
    { id: 'prop', kind: 'box', label: 'PROPORTIONING UNITS', x: 40, y: 250, w: 600, h: 46, part: 'da42sys-ice-panels', active: fed, status: (c) => `${Math.round(I(c).press * 100)} % PRESSURE` },
    ...[['wl', 'L WING', 40, 110], ['wr', 'R WING', 160, 110], ['hs', 'H STAB', 280, 110], ['vs', 'FIN', 400, 110]].map(([id, l, x, w]) => ({
      id, kind: 'box', label: l, x, y: 350, w, h: 46, part: 'da42sys-ice-panels', active: fed, status: (c) => (fed(c) ? 'WET' : 'DRY'),
    })),
    { id: 'props', kind: 'box', label: 'PROP SLINGERS', x: 520, y: 350, w: 120, h: 46, part: 'da42sys-ice-panels', active: fed, status: (c) => (fed(c) ? 'WET' : 'DRY') },
    { id: 'wbar', kind: 'box', label: 'WINDSHIELD SPRAY BAR', x: 700, y: 350, w: 260, h: 46, part: 'da42sys-ice-windshield', active: (c) => I(c).windRun },
    { id: 'hdr', kind: 'label', label: 'PITOT HEAT & ICE LIGHT', x: 40, y: 432 },
    { id: 'psw', kind: 'box', label: 'PITOT HEAT', x: 40, y: 446, w: 200, h: 46, part: 'da42sys-ice-pitot', active: (c) => I(c).pitotOn, control: { key: 'pitotHeat', type: 'toggle' } },
    { id: 'probe', kind: 'box', label: 'PITOT / STATIC PROBE', x: 270, y: 446, w: 220, h: 46, part: 'da42sys-ice-pitot', active: (c) => I(c).pitotOn,
      status: (c) => (I(c).pitotOn ? 'HEATED' : I(c).pitotFail ? 'HEATER FAIL' : 'COLD') },
    { id: 'light', kind: 'box', label: 'ICE LIGHT', x: 700, y: 446, w: 260, h: 46, part: 'da42sys-ice-light', active: (c) => I(c).light, control: { key: 'light.ice', type: 'toggle' } },
    { id: 'accr', kind: 'box', label: 'AIRFRAME ICE', x: 40, y: 520, w: 300, h: 46, part: 'da42sys-ice-panels', active: (c) => I(c).accr >= 0.05, status: (c) => I(c).iceText },
    { id: 'cond', kind: 'box', label: 'CONDITIONS', x: 370, y: 520, w: 220, h: 46, part: 'da42sys-ice-panels', active: (c) => I(c).cond, control: { key: 'ice.cond', type: 'toggle', on: 'IN ICING', off: 'CLEAR' } },
    { id: 'aLvl', kind: 'annun', label: 'DEICE LVL LO', x: 40, y: 590, w: 200, h: 30, part: 'da42sys-ice-tank', active: (c) => I(c).lvlLo },
    { id: 'aPres', kind: 'annun', label: 'DEIC PRES LO', x: 270, y: 590, w: 200, h: 30, part: 'da42sys-ice-pumps', active: (c) => I(c).presLo },
    { id: 'aPitot', kind: 'annun', label: 'PITOT FAIL', x: 500, y: 590, w: 200, h: 30, part: 'da42sys-ice-pitot', active: (c) => I(c).pitotFail },
  ],
  lines: [
    { pts: [[240, 59], [290, 59]], live: (c) => I(c).pumping || I(c).windRun },
    { pts: [[430, 59], [460, 59]], live: (c) => I(c).pumping },
    { pts: [[360, 36], [360, 14], [885, 14], [885, 36]], live: (c) => I(c).windRun },
    { pts: [[560, 82], [560, 250]], live: fed },
    ...[95, 215, 335, 455, 580].map((x) => ({ pts: [[x, 296], [x, 350]], live: fed })),
    { pts: [[885, 82], [885, 350]], live: (c) => I(c).windRun },
    // switches (electrical)
    { pts: [[130, 170], [130, 140], [520, 140], [520, 82]], live: (c) => I(c).powered && I(c).mode !== 'OFF', kind: 'tie' },
    { pts: [[750, 170], [750, 59], [810, 59]], live: (c) => I(c).windRun, kind: 'tie' },
    { pts: [[240, 469], [270, 469]], live: (c) => I(c).pitotOn, kind: 'tie' },
  ],
});

meta.parts.push(
  { id: 'da42sys-ice-tank', category: 'da42sys-ice', name: 'TKS Fluid Tank & Filter', where: 'Fuselage · filler accessible from outside',
    what: 'The tank that holds the glycol-based de-icing fluid, with a level sensor and a filter downstream.',
    how: 'The metering pump and the windshield pump draw fluid from the tank through the filter. The G1000 shows the quantity, and a low-level sensor raises the DEICE LVL LO caution.',
    notes: [
      'Here a full tank is 30 litres: about 2.5 h in NORM and 1.25 h in HIGH (sped up in the trainer). Real quantities and endurance are in the supplement.',
      'Check the quantity before flight into known or forecast icing; plan to have fluid left for the descent and approach.',
    ] },
  { id: 'da42sys-ice-pumps', category: 'da42sys-ice', name: 'Metering Pumps & Mode Switch', where: 'Fuselage · switches on the instrument panel',
    what: 'Two electric metering pumps (main and alternate) that deliver fluid at a set rate, selected with the mode and pump switches.',
    how: 'NORM delivers the basic rate for normal icing; HIGH doubles it for heavier icing or to clear ice that has formed. If the pressure drops (DEIC PRES LO), select HIGH, then the other pump (here the MAIN / ALTN switch), as the checklist describes.',
    notes: ['Both pumps run from the left main bus in this model.', 'Turn the system on before entering icing conditions so the panels are already wet.'] },
  { id: 'da42sys-ice-panels', category: 'da42sys-ice', name: 'Porous Panels & Propeller Slingers', where: 'Leading edges of the wings, horizontal and vertical stabilizers · propeller hubs',
    what: 'Titanium panels with laser-drilled holes that weep fluid over the leading edges, and slinger rings that spread fluid along the propeller blades.',
    how: 'Proportioning units share the flow between the panels and the slingers. The fluid lowers the freezing point of the water hitting the surface, so ice can\'t bond and runback flows off.',
    notes: ['Use the ice light to check the leading edges at night.', 'In this trainer ice builds when you are in icing conditions without enough fluid, and sheds once the panels are wet.'] },
  { id: 'da42sys-ice-windshield', category: 'da42sys-ice', name: 'Windshield De-Ice', where: 'Spray bar ahead of the windshield · button on the panel',
    what: 'A separate pump and spray bar that wet the windshield with fluid on demand.',
    how: 'Each press runs the pump for a few seconds to clear the forward view, for example before the approach. It uses fluid from the same tank.',
    notes: [] },
  { id: 'da42sys-ice-pitot', category: 'da42sys-ice', name: 'Pitot Heat', where: 'Pitot / static probe under the left wing · switch on the panel',
    what: 'An electric heater in the combined pitot / static probe.',
    how: 'Switched on before flight in visible moisture. The G1000 shows PITOT HT OFF with the switch off and PITOT FAIL if the switch is on but the heater has no power or has failed.',
    notes: ['A blocked pitot makes the airspeed act like an altimeter in a climb or descent: cross-check attitude and power.'] },
  { id: 'da42sys-ice-light', category: 'da42sys-ice', name: 'Ice Inspection Light', where: 'Left fuselage side, aimed at the left wing leading edge',
    what: 'A light that shows the wing leading edge at night so the crew can see ice building up.',
    how: 'Switched on from the panel when needed.',
    notes: [] },
);

// ------------------------------------------------------------------ failures (Failures mode)
meta.failures = [
  {
    id: 'da42-tks-main', title: 'De-ice pressure low (TKS pump failure)', system: 'da42-ice', group: 'Ice Protection',
    setup: { ...IN_FLIGHT, 'ice.mode': 'NORM', 'ice.cond': true }, flags: ['fail.tks.main'],
    summary: 'In icing with TKS on, the selected metering pump fails. Fluid stops, pressure decays and DEIC PRES LO comes on. Selecting the other pump restores the flow.',
    effects: (c) => [
      eff('Selected metering pump', c.ice.pumpOK),
      eff('Fluid flowing to the panels', c.ice.pumping),
      eff(`Proportioning unit pressure ${Math.round(c.ice.press * 100)} %`, c.ice.press >= 0.5),
      eff(`Airframe ice: ${c.ice.iceText}`, c.ice.accr < 0.3),
      note('Set the TKS mode to HIGH, then the pump switch to ALTN on the schematic: flow and pressure come back.'),
    ],
    know: [
      'DEIC PRES LO: switch the de-ice system to HIGH.',
      'If it stays on, select the other pump (PUMP 1 / PUMP 2; this model shows it as MAIN / ALTN), priming it with the windshield pump if necessary. Still on: use the ALTERNATE switch.',
      'Still on after that: ice protection failure. Fly 118 to 156 KIAS until final, flaps no further than APP, at least 90 / 93 KIAS on the approach with residual ice, and allow 20 % more than the flaps LDG landing distance.',
      'If the light goes out, continue while monitoring the system and the fluid level.',
      ref('DEIC PRES LO (abnormal) and ice protection failure'),
    ],
  },
  {
    id: 'da42-pitot-heat', title: 'Pitot heat failure', system: 'da42-ice', group: 'Ice Protection',
    setup: { ...IN_FLIGHT }, flags: ['fail.pitotHeat'],
    summary: 'The pitot heater fails with PITOT HEAT on. PITOT FAIL caution. In icing conditions the probe can ice and the airspeed become unreliable.',
    effects: (c) => [
      eff('Pitot probe heated', c.ice.pitotOn),
      eff('PITOT HEAT switch ON', !!c.s.pitotHeat),
      note('An iced pitot gives wrong airspeed. Compare with attitude, power and GPS ground speed.'),
    ],
    know: [
      'Check PITOT HEAT is ON if you are in icing conditions.',
      'Expect to lose the airspeed indication, and (with the stall warning heater) the aural stall warning.',
      'Leave the area with icing conditions, following the unintentional flight into icing procedure.',
      ref('PITOT FAIL / PITOT HT OFF (abnormal)'),
    ],
  },
  {
    id: 'da42-icing', title: 'Inadvertent icing encounter (TKS off)', system: 'da42-ice', group: 'Ice Protection',
    setup: { ...IN_FLIGHT, 'ice.cond': true }, flags: [],
    summary: 'The aircraft enters icing conditions with TKS off. Ice builds on the airframe and, with enough of it, on the engine intake filters (INTAKE FILTER ICING).',
    effects: (c) => [
      eff(`Airframe ice: ${c.ice.iceText}`, c.ice.accr < 0.3),
      eff('TKS fluid flowing', c.ice.pumping),
      eff('Intake filters clear', !c.env.filterIce[0] && !c.env.filterIce[1]),
      eff('Pitot heated', c.ice.pitotOn),
      note('Turn TKS to HIGH on the schematic and watch the ice clear; the Environment & Air schematic shows the intake filters and alternate air.'),
    ],
    know: [
      'Leave the icing area.',
      'With TKS fitted: de-ice system HIGH (and MAX), pitot heat ON, cabin heat and defrost ON, alternate air OPEN, windshield de-ice as needed.',
      'Speeds in ice: stall speeds rise by about 4 to 6 KIAS, the blue line becomes 88 KIAS (90 above 1900 kg), and the operating speed in ice is 118 to 156 KIAS. Flaps LDG are not used for an approach in ice.',
      'If the de-ice system doesn\'t work properly, continue with the ice protection failure procedure.',
      ref('Unintentional flight into icing / inadvertent icing encounter (emergency)'),
    ],
  },
];

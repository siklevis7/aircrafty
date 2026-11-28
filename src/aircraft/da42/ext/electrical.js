// DA42 NG electrical system (28 V DC): main battery, two engine-driven alternators, the battery bus
// joining the L and R main buses, essential and avionics buses, the engine ECU buses with their
// backup batteries, the emergency battery and external power. Simplified study model: which source
// powers which bus follows the published descriptions; voltages, loads and battery capacities are
// representative and the battery runs down much faster than in reality.
import { SIDES, side, fk, clamp01, fmt1, pct, eff, note, IN_FLIGHT, ref } from './common.js';

const SPEED = 20; // battery drain / charge speed-up
const BAT_AH = 13.6; // main battery (typical NG installation)
const ECU_BAK_MIN = 30; // ECU backup batteries: about 30 min of engine operation
const EMERG_MIN = 90; // emergency battery: about 1.5 h for the standby attitude and flood light
const VOLTS_LOW = 25.0; // bus voltage below which the VOLTS LOW caution shows (representative)

const battVolts = (soc) => (soc >= 0.15 ? 23.5 + 1.4 * (soc - 0.15) / 0.85 : 19 + 4.5 * (soc / 0.15));

export const meta = {
  categories: [{ id: 'da42sys-elec', label: 'Electrical' }],
  labels: {
    'elec.altnFailL': ['L ALTN FAIL', 'amber'], 'elec.altnFailR': ['R ALTN FAIL', 'amber'],
    'elec.voltsLowL': ['L VOLTS LOW', 'amber'], 'elec.voltsLowR': ['R VOLTS LOW', 'amber'],
  },
  normal: {
    'elec.master': true, 'elec.alt1': true, 'elec.alt2': true, 'elec.avionics': true, 'elec.essBus': false,
    'elec.emergency': false, 'elec.extPower': false, 'elec.soc': 0.95, 'elec.ecuBak': 1, 'elec.emerg': 1,
    'fail.alt.l': false, 'fail.alt.r': false, 'fail.battery': false,
  },
  scenario: [{ label: 'Elec master', key: 'elec.master', options: [{ value: false, label: 'Off' }, { value: true, label: 'On' }] }],
  schematics: [],
  parts: [],
};

export function create(ctx) {
  function model(S) {
    const rd = ctx.readings();
    const master = !!S['elec.master'];
    const batt = !S['fail.battery'] && S['elec.soc'] > 0.01;
    const ext = !!S['elec.extPower'] && !!S.onGround;
    // an alternator produces whenever its engine turns fast enough (field from its own control unit)
    const altGen = SIDES.map((n) => !!S[`eng${n}`] && rd.eng[n - 1].rpm > 600 && !S[fk('alt', n)]);
    // ... but only feeds its main bus with its ALT switch ON (and the master relay closed)
    const altOn = SIDES.map((n) => altGen[n - 1] && !!S[`elec.alt${n}`] && master);
    const charging = altOn[0] || altOn[1] || (ext && master);
    const battBus = master && (batt || charging);
    const bv = battVolts(S['elec.soc']);
    const busV = SIDES.map((n) => {
      if (!battBus) return 0;
      if (altOn[n - 1]) return 28.0;
      if (altOn[2 - n]) return 27.6; // fed from the other alternator through the battery bus
      if (ext && master) return 28.0;
      return bv;
    });
    const mainPow = busV.map((v) => v >= 20); // G1000 and most loads drop out below about 20 V
    // ESSENTIAL BUS switch ON: the essential bus is fed straight from the battery, bypassing the
    // normal feed from the main buses; non-essential loads (MFD...) are shed
    const essDirect = !!S['elec.essBus'];
    const essV = essDirect ? (batt ? (charging ? 28.0 : bv) : ext ? 28.0 : 0) : Math.max(busV[0], busV[1]);
    const ess = essV >= 20;
    const avionics = !!S['elec.avionics'] && mainPow[1]; // avionics bus hangs off the R main bus
    const mfd = mainPow[0] && !essDirect;
    // engine ECU buses: own alternator (even with the ALT switch OFF), else the main bus, else the backup batteries
    const ecuSrc = SIDES.map((n) => {
      if (altGen[n - 1]) return 'ALT';
      if (mainPow[n - 1]) return 'MAIN';
      if ((S[`engMaster${n}`] || S[`eng${n}`]) && S['elec.ecuBak'] > 0.005) return 'BACKUP';
      return null;
    });
    const emergOn = !!S['elec.emergency'] && S['elec.emerg'] > 0.005;
    const stby = ess || emergOn;
    // representative loads per main bus
    const load = (mainPow[0] || mainPow[1] ? 8 : 0) + (mfd ? 3 : 0) + (avionics ? 7 : 0) + (S.pitotHeat && mainPow[0] ? 8 : 0)
      + (S['light.landing'] ? 4 : 0) + (S['light.taxi'] ? 3 : 0) + (S['ice.mode'] && S['ice.mode'] !== 'OFF' && mainPow[0] ? 5 : 0);
    const essLoad = ess ? 6 : 0;
    const altAmps = altOn[0] && altOn[1] ? [load / 2, load / 2] : altOn[0] ? [load, 0] : altOn[1] ? [0, load] : [0, 0];
    const charge = charging && batt && S['elec.soc'] < 0.99 ? 6 : 0;
    const amps = SIDES.map((n) => (altGen[n - 1] ? altAmps[n - 1] + (altOn[n - 1] ? charge / (altOn[0] && altOn[1] ? 2 : 1) : 0) + 3 : 0)); // +3 A: ECU, fuel pumps
    const discharging = battBus && !charging && batt;
    const altnFail = SIDES.map((n) => master && !!S[`elec.alt${n}`] && !altGen[n - 1]);
    const voltsLow = SIDES.map((n) => master && busV[n - 1] > 0 && busV[n - 1] < VOLTS_LOW);
    return {
      master, batt, ext, altGen, altOn, charging, battBus, busV, mainPow, ess, essV, essDirect, avionics, mfd,
      pfd: ess, ecuSrc, ecuBus: ecuSrc.map((x) => !!x), emergOn, stby, load: load + (essDirect ? essLoad : 0), amps,
      discharging, altnFail, voltsLow, battVolts: bv,
    };
  }

  const ext = {
    id: 'elec',
    model,
    state: {
      'elec.extPower': false,
      'elec.soc': 0.95, 'elec.ecuBak': 1, 'elec.emerg': 1,
      'fail.alt.l': false, 'fail.alt.r': false, 'fail.battery': false,
    },
    set(key, value, api) {
      const S = api.state;
      if (key === 'elec.extPower') {
        if (value && !S.onGround) return api.deny('External power is a ground supply: plug it in on the ground.');
        S[key] = !!value;
        if (value) api.emit({ type: 'info', message: 'External power connected: with the ELECTRIC MASTER ON it feeds the battery bus (and charges the battery). Use it for ground checks or starting as the AFM allows.' });
        return { ok: true };
      }
      if (key === 'onGround' && value === false && S['elec.extPower']) {
        S['elec.extPower'] = false;
        api.emit({ type: 'info', message: 'External power disconnected before taxi.' });
      }
      return undefined;
    },
    update(dt, api) {
      const S = api.state;
      const m = model(S);
      const k = SPEED * dt / 3600;
      if (m.charging && m.batt) S['elec.soc'] = clamp01(S['elec.soc'] + 8 * k / BAT_AH * 3);
      else if (m.discharging) S['elec.soc'] = clamp01(S['elec.soc'] - (m.load + 2) * k / BAT_AH);
      // ECU backup batteries: drained only while they are the last source of an ECU bus
      const onBak = m.ecuSrc.filter((x) => x === 'BACKUP').length;
      if (onBak) S['elec.ecuBak'] = clamp01(S['elec.ecuBak'] - onBak * 0.5 * SPEED * dt / (ECU_BAK_MIN * 60));
      else if (m.altGen[0] || m.altGen[1] || m.mainPow[0]) S['elec.ecuBak'] = clamp01(S['elec.ecuBak'] + SPEED * dt / (ECU_BAK_MIN * 60));
      // emergency battery: not recharged in flight
      if (S['elec.emergency'] && S['elec.emerg'] > 0) S['elec.emerg'] = clamp01(S['elec.emerg'] - SPEED * dt / (EMERG_MIN * 60));
    },
    compute(S) {
      const m = model(S);
      const cas = [];
      for (const n of SIDES) {
        if (m.altnFail[n - 1]) cas.push({ t: `${side(n)} ALTN FAIL`, lvl: 'caut' });
      }
      for (const n of SIDES) if (m.voltsLow[n - 1]) cas.push({ t: `${side(n)} VOLTS LOW`, lvl: 'caut' });
      return { ...m, cas };
    },
    ann(r) {
      return { 'elec.altnFailL': r.altnFail[0], 'elec.altnFailR': r.altnFail[1], 'elec.voltsLowL': r.voltsLow[0], 'elec.voltsLowR': r.voltsLow[1] };
    },
  };
  ctx.elec = model;
  return ext;
}

// ------------------------------------------------------------------ schematic
const E = (c) => c.elec;
const altStatus = (n) => (c) => {
  const e = E(c);
  if (c.s[fk('alt', n)]) return 'FAILED';
  if (!c.s[`eng${n}`]) return 'ENGINE STOPPED';
  if (!e.altGen[n - 1]) return 'NO OUTPUT';
  if (!c.s[`elec.alt${n}`]) return 'SWITCH OFF · ECU ONLY';
  if (!e.master) return 'MASTER OFF · ECU ONLY';
  return `ON LINE · ${Math.round(e.amps[n - 1])} A`;
};
const ecuStatus = (n, which) => (c) => {
  const p = c.powerplant?.engines?.[n - 1];
  if (!p) return '';
  if (c.s[fk(`ecu${which}`, n)]) return 'FAILED';
  if (!p.ecuPow[which]) return 'NO POWER';
  return p.active === which ? 'ACTIVE' : 'STANDBY';
};

meta.schematics.push({
  id: 'da42-elec', category: 'da42sys-elec', title: 'Electrical', color: 'elec',
  intro: '28 V DC. Each engine-driven alternator feeds its main bus; the battery bus joins both main buses to the battery. Each engine\'s ECU bus is fed by its own alternator, the main bus or the ECU backup batteries. Click a switch to operate it.',
  nodes: [
    { id: 'altL', kind: 'source', label: 'ALTERNATOR L', x: 40, y: 24, w: 200, h: 54, part: 'da42sys-alternator', active: (c) => E(c).altGen[0], status: altStatus(1) },
    { id: 'ext', kind: 'source', label: 'EXT POWER', x: 260, y: 24, w: 140, h: 54, part: 'da42sys-extpower', active: (c) => E(c).ext, control: { key: 'elec.extPower', type: 'toggle', on: 'CONNECTED', off: 'NOT CONN.' } },
    { id: 'batt', kind: 'source', label: 'MAIN BATTERY', x: 420, y: 24, w: 160, h: 54, part: 'da42sys-battery', active: (c) => E(c).batt && E(c).battBus,
      status: (c) => (c.s['fail.battery'] ? 'FAILED' : `${fmt1(E(c).battVolts)} V · ${pct(c.s['elec.soc'])}${E(c).discharging ? ' ▼' : E(c).charging && E(c).batt ? ' ▲' : ''}`) },
    { id: 'altR', kind: 'source', label: 'ALTERNATOR R', x: 760, y: 24, w: 200, h: 54, part: 'da42sys-alternator', active: (c) => E(c).altGen[1], status: altStatus(2) },
    { id: 'swAltL', kind: 'valve', label: 'ALT L', x: 140, y: 130, orient: 'v', part: 'da42sys-alternator', active: (c) => E(c).altOn[0], control: { key: 'elec.alt1', type: 'toggle' } },
    { id: 'swMaster', kind: 'valve', label: 'ELECT. MASTER', x: 500, y: 140, orient: 'v', part: 'da42sys-battery', active: (c) => E(c).master, control: { key: 'elec.master', type: 'toggle' } },
    { id: 'swAltR', kind: 'valve', label: 'ALT R', x: 860, y: 130, orient: 'v', part: 'da42sys-alternator', active: (c) => E(c).altOn[1], control: { key: 'elec.alt2', type: 'toggle' } },
    { id: 'mainL', kind: 'bus', label: 'L MAIN BUS', x: 40, y: 200, w: 300, part: 'da42sys-buses', active: (c) => E(c).mainPow[0] },
    { id: 'battBus', kind: 'bus', label: 'BATTERY BUS', x: 400, y: 200, w: 200, part: 'da42sys-buses', active: (c) => E(c).battBus },
    { id: 'mainR', kind: 'bus', label: 'R MAIN BUS', x: 660, y: 200, w: 300, part: 'da42sys-buses', active: (c) => E(c).mainPow[1] },
    { id: 'loadsL', kind: 'box', label: 'MFD · TKS · LIGHTS', x: 60, y: 238, w: 220, h: 46, part: 'da42sys-buses', active: (c) => E(c).mainPow[0], status: (c) => (E(c).busV[0] ? `${fmt1(E(c).busV[0])} V` : 'NO POWER') },
    { id: 'essSw', kind: 'box', label: 'ESS BUS', x: 420, y: 240, w: 160, h: 34, part: 'da42sys-essbus', active: (c) => E(c).essDirect && E(c).ess, control: { key: 'elec.essBus', type: 'toggle' } },
    { id: 'swAv', kind: 'valve', label: 'AVIONIC MASTER', x: 820, y: 255, orient: 'v', part: 'da42sys-avionics', active: (c) => E(c).avionics, control: { key: 'elec.avionics', type: 'toggle' } },
    { id: 'essBus', kind: 'bus', label: 'ESSENTIAL BUS', x: 380, y: 300, w: 240, part: 'da42sys-essbus', active: (c) => E(c).ess },
    { id: 'avBus', kind: 'bus', label: 'AVIONICS BUS', x: 720, y: 300, w: 240, part: 'da42sys-avionics', active: (c) => E(c).avionics },
    { id: 'essLoads', kind: 'box', label: 'PFD · AHRS · ADC · COM 1', x: 380, y: 330, w: 240, h: 46, part: 'da42sys-essbus', active: (c) => E(c).ess, status: (c) => (E(c).ess ? `${fmt1(E(c).essV)} V${E(c).essDirect ? ' · DIRECT' : ''}` : 'NO POWER') },
    { id: 'avLoads', kind: 'box', label: 'AUDIO · COM 2 · AP', x: 730, y: 330, w: 230, h: 46, part: 'da42sys-avionics', active: (c) => E(c).avionics, status: (c) => (E(c).avionics ? 'POWERED' : 'OFF') },
    { id: 'ecuBak', kind: 'box', label: 'ECU BACKUP BATT.', x: 400, y: 403, w: 200, h: 46, part: 'da42sys-ecubackup', active: (c) => E(c).ecuSrc.includes('BACKUP'),
      status: (c) => `${E(c).ecuSrc.includes('BACKUP') ? 'IN USE · ' : ''}${pct(c.s['elec.ecuBak'])}` },
    { id: 'ecuBusL', kind: 'bus', label: 'L ENG ECU BUS', x: 40, y: 420, w: 300, part: 'da42sys-ecubus', active: (c) => E(c).ecuBus[0] },
    { id: 'ecuBusR', kind: 'bus', label: 'R ENG ECU BUS', x: 660, y: 420, w: 300, part: 'da42sys-ecubus', active: (c) => E(c).ecuBus[1] },
    { id: 'ecuAL', kind: 'box', label: 'ECU A', x: 60, y: 458, w: 120, h: 40, part: 'da42sys-ecu', active: (c) => c.powerplant?.engines?.[0]?.active === 'A', status: ecuStatus(1, 'A') },
    { id: 'ecuBL', kind: 'box', label: 'ECU B', x: 200, y: 458, w: 120, h: 40, part: 'da42sys-ecu', active: (c) => c.powerplant?.engines?.[0]?.active === 'B', status: ecuStatus(1, 'B') },
    { id: 'ecuAR', kind: 'box', label: 'ECU A', x: 820, y: 458, w: 120, h: 40, part: 'da42sys-ecu', active: (c) => c.powerplant?.engines?.[1]?.active === 'A', status: ecuStatus(2, 'A') },
    { id: 'ecuBR', kind: 'box', label: 'ECU B', x: 680, y: 458, w: 120, h: 40, part: 'da42sys-ecu', active: (c) => c.powerplant?.engines?.[1]?.active === 'B', status: ecuStatus(2, 'B') },
    { id: 'emBat', kind: 'box', label: 'EMERGENCY BATTERY', x: 40, y: 530, w: 230, h: 46, part: 'da42sys-emergbatt', active: (c) => E(c).emergOn, status: (c) => `${E(c).emergOn ? 'IN USE · ' : ''}${pct(c.s['elec.emerg'])}` },
    { id: 'emSw', kind: 'box', label: 'EMERG', x: 290, y: 530, w: 110, h: 46, part: 'da42sys-emergbatt', active: (c) => E(c).emergOn, control: { key: 'elec.emergency', type: 'toggle' } },
    { id: 'stby', kind: 'box', label: 'STBY ATTITUDE · FLOOD', x: 420, y: 530, w: 240, h: 46, part: 'da42sys-emergbatt', active: (c) => E(c).stby, status: (c) => (E(c).ess ? 'FROM ESS BUS' : E(c).emergOn ? 'FROM EMERG BATT' : 'NO POWER') },
    { id: 'ecuSrcRtxt', kind: 'box', label: 'ECU BUS SUPPLY', x: 700, y: 530, w: 260, h: 46, part: 'da42sys-ecubus', active: (c) => E(c).ecuBus[0] || E(c).ecuBus[1],
      status: (c) => `L ${({ ALT: 'ALT', MAIN: 'MAIN', BACKUP: 'BKUP' }[E(c).ecuSrc[0]] || '—')} · R ${({ ALT: 'ALT', MAIN: 'MAIN', BACKUP: 'BKUP' }[E(c).ecuSrc[1]] || '—')}` },
    { id: 'aAltL', kind: 'annun', label: 'L ALTN FAIL', x: 40, y: 600, w: 200, h: 28, part: 'da42sys-alternator', active: (c) => E(c).altnFail[0] },
    { id: 'aVL', kind: 'annun', label: 'L VOLTS LOW', x: 270, y: 600, w: 200, h: 28, part: 'da42sys-buses', active: (c) => E(c).voltsLow[0] },
    { id: 'aVR', kind: 'annun', label: 'R VOLTS LOW', x: 530, y: 600, w: 200, h: 28, part: 'da42sys-buses', active: (c) => E(c).voltsLow[1] },
    { id: 'aAltR', kind: 'annun', label: 'R ALTN FAIL', x: 760, y: 600, w: 200, h: 28, part: 'da42sys-alternator', active: (c) => E(c).altnFail[1] },
  ],
  lines: [
    // alternators to their main buses through the ALT switches
    { pts: [[140, 78], [140, 110]], live: (c) => E(c).altGen[0] },
    { pts: [[140, 150], [140, 200]], live: (c) => E(c).altOn[0] },
    { pts: [[860, 78], [860, 110]], live: (c) => E(c).altGen[1] },
    { pts: [[860, 150], [860, 200]], live: (c) => E(c).altOn[1] },
    // battery through the master relay; external power to the battery bus
    { pts: [[500, 78], [500, 120]], live: (c) => E(c).batt && E(c).master },
    { pts: [[500, 160], [500, 200]], live: (c) => E(c).battBus },
    { pts: [[330, 78], [330, 170], [450, 170], [450, 200]], live: (c) => E(c).ext && E(c).master },
    // battery bus ties to the main buses
    { pts: [[340, 206], [400, 206]], live: (c) => E(c).battBus },
    { pts: [[600, 206], [660, 206]], live: (c) => E(c).battBus },
    // normal essential bus feed from the main buses, or direct from the battery with ESS BUS ON
    { pts: [[320, 212], [320, 306], [380, 306]], live: (c) => E(c).mainPow[0] && !E(c).essDirect },
    { pts: [[680, 212], [680, 306], [620, 306]], live: (c) => E(c).mainPow[1] && !E(c).essDirect },
    { pts: [[500, 212], [500, 240]], live: (c) => E(c).essDirect && E(c).ess },
    { pts: [[500, 274], [500, 300]], live: (c) => E(c).essDirect && E(c).ess },
    // avionics bus from the R main bus
    { pts: [[820, 212], [820, 235]], live: (c) => E(c).mainPow[1] },
    { pts: [[820, 275], [820, 300]], live: (c) => E(c).avionics },
    // ECU buses: main bus feed, own alternator (bypasses the ALT switch), backup batteries
    { pts: [[300, 212], [300, 420]], live: (c) => E(c).ecuSrc[0] === 'MAIN' },
    { pts: [[700, 212], [700, 420]], live: (c) => E(c).ecuSrc[1] === 'MAIN' },
    { pts: [[40, 51], [25, 51], [25, 426], [40, 426]], live: (c) => E(c).ecuSrc[0] === 'ALT' },
    { pts: [[960, 51], [975, 51], [975, 426], [960, 426]], live: (c) => E(c).ecuSrc[1] === 'ALT' },
    { pts: [[400, 426], [340, 426]], live: (c) => E(c).ecuSrc[0] === 'BACKUP' },
    { pts: [[600, 426], [660, 426]], live: (c) => E(c).ecuSrc[1] === 'BACKUP' },
    { pts: [[120, 432], [120, 458]], live: (c) => E(c).ecuBus[0] },
    { pts: [[260, 432], [260, 458]], live: (c) => E(c).ecuBus[0] || E(c).ecuBus[1] },
    { pts: [[880, 432], [880, 458]], live: (c) => E(c).ecuBus[1] },
    { pts: [[740, 432], [740, 458]], live: (c) => E(c).ecuBus[1] || E(c).ecuBus[0] },
    // emergency battery to the standby attitude and flood light
    { pts: [[270, 553], [290, 553]], live: (c) => E(c).emergOn },
    { pts: [[400, 553], [420, 553]], live: (c) => E(c).emergOn },
  ],
});

meta.parts.push(
  { id: 'da42sys-battery', category: 'da42sys-elec', name: 'Main Battery & ELECTRIC MASTER', where: 'Electrical · battery behind the cabin (installation dependent)',
    what: 'A 24 V lead-acid battery (13.6 Ah in a typical NG installation) that powers the starters and the aircraft before the alternators come on line, and backs them up.',
    how: 'The ELECTRIC MASTER closes the battery relay and connects the battery to the battery bus, which feeds both main buses and the starters. Once an alternator is on line it charges the battery through the same path.',
    notes: [
      'With both alternators off line the battery alone carries every load, so the VOLTS LOW cautions come on and the voltage keeps falling. The G1000 displays drop out once the voltage is too low (about 20 V here).',
      'Battery run-down is sped up here: about two minutes with normal loads, longer with the ESSENTIAL BUS switch ON.',
      'A flat battery means a hard start: an external power start or a battery check follows the AFM.',
    ] },
  { id: 'da42sys-alternator', category: 'da42sys-elec', name: 'Alternators & ALT Switches', where: 'One on each engine · ALT L / ALT R switches on the lower left panel',
    what: 'Each AE300 drives a 28 V alternator (70 A in a typical installation) with its own alternator control unit, which also detects failures and raises the ALTN FAIL caution.',
    how: 'ALT ON connects that alternator to its main bus; the battery bus ties both sides, so one alternator can carry the whole aircraft. Even with the ALT switch OFF, a running alternator still supplies its own control unit, the engine ECU bus (ECUs and fuel pumps) and the ECU backup batteries, but no longer the main bus.',
    notes: [
      'A known trap: with the ALT switches OFF there is no ALTN FAIL caution, and the ammeters still show current (the ECU bus load). Only the VOLTS LOW cautions and a falling voltage give it away, and the battery runs flat. Check the switches with the checklist after start.',
      'With one alternator failed the other side still keeps both buses up: only that side\'s ALTN FAIL shows.',
      'Fail flags in this model: fail.alt.l, fail.alt.r.',
    ],
    tryIt: [{ label: 'ALT L off', toggle: 'elec.alt1' }] },
  { id: 'da42sys-buses', category: 'da42sys-elec', name: 'Main & Battery Buses', where: 'Electrical · circuit breaker panel',
    what: 'The battery bus sits between the battery and the two main buses (L and R). The G1000 shows one voltmeter per main bus.',
    how: 'Each main bus is fed by its own alternator and, through the battery bus, by the battery and the other alternator. The L main bus carries loads such as the MFD, lights and ice protection; the R main bus also feeds the avionics bus. The exact load split is in the AFM wiring diagrams.',
    notes: ['The load names on the schematic are examples, not a complete list.', 'VOLTS LOW: that bus is below about 25 V here, i.e. it is running on the battery.'] },
  { id: 'da42sys-essbus', category: 'da42sys-elec', name: 'Essential Bus & ESS BUS Switch', where: 'Electrical · guarded switch on the lower left panel',
    what: 'The essential bus carries the equipment needed to keep flying safely on battery power: the PFD, attitude and air data, a COM / NAV and similar.',
    how: 'Normally it is fed from the main buses. ESSENTIAL BUS ON (electrical failure procedure) feeds it directly from the battery and sheds non-essential loads such as the MFD, so the battery lasts longer.',
    notes: ['On the G1000 the PFD switches to a reversionary layout with the engine indications when the MFD is shed.', 'Follow the AFM electrical failure checklist for when to use it.'] },
  { id: 'da42sys-avionics', category: 'da42sys-elec', name: 'Avionics Bus & AVIONIC MASTER', where: 'Electrical · lower left panel',
    what: 'The avionics bus powers the audio panel, the second COM / NAV, the autopilot and other avionics.',
    how: 'It is fed from the R main bus through the AVIONIC MASTER switch, which is kept OFF during engine start.',
    notes: ['The GFC 700 autopilot needs the avionics bus.'],
    tryIt: [{ label: 'AVIONIC MASTER', toggle: 'elec.avionics' }] },
  { id: 'da42sys-ecubus', category: 'da42sys-elec', name: 'Engine ECU Buses', where: 'One per engine',
    what: 'Each engine has its own ECU bus supplying its two ECUs and its electric fuel pumps, so an aircraft electrical failure does not stop the engines.',
    how: 'The ECU bus is fed by that engine\'s alternator whenever the engine runs, by its main bus, and by the ECU backup batteries as the last resort. ECU B can also draw on the opposite engine\'s ECU bus.',
    notes: ['If the alternator, the main bus and the backup batteries are all lost, the ECUs lose power and the engine stops.'] },
  { id: 'da42sys-ecubackup', category: 'da42sys-elec', name: 'ECU Backup Batteries', where: 'Electrical · two 12 V batteries',
    what: 'Two small 12 V batteries that keep the engine ECUs running for about 30 minutes after a complete loss of alternator and main battery power.',
    how: 'They are charged in normal operation and take over automatically when an ECU bus has no other supply. Here they run down about 20 times faster than in reality.',
    notes: ['They protect the engines, not the avionics: plan to land as soon as practical after a total electrical failure.'] },
  { id: 'da42sys-emergbatt', category: 'da42sys-elec', name: 'Emergency Battery', where: 'Instrument panel area · EMERGENCY switch',
    what: 'A non-rechargeable battery pack that powers the standby attitude indicator and the flood light for about 1.5 hours.',
    how: 'The guarded EMERGENCY switch connects it after a total electrical failure, so attitude information and some light remain when the essential bus is lost.',
    notes: ['It is checked and replaced on a schedule, not charged by the aircraft.'],
    tryIt: [{ label: 'EMERGENCY switch', toggle: 'elec.emergency' }] },
  { id: 'da42sys-extpower', category: 'da42sys-elec', name: 'External Power', where: 'Receptacle on the fuselage (installation dependent)',
    what: 'A 28 V ground power socket for starting and ground checks.',
    how: 'With the ELECTRIC MASTER ON, external power feeds the battery bus and charges the battery. It is a ground-only supply: it is disconnected before taxi.',
    notes: ['A start on external power with a flat battery has its own AFM considerations.'],
    tryIt: [{ label: 'Ground power', toggle: 'elec.extPower' }] },
  { id: 'da42sys-ecu', category: 'da42sys-elec', name: 'ECU A & ECU B (power supply)', where: 'Engine compartment · one pair per engine',
    what: 'The two engine control units of each FADEC. Only one controls the engine at a time; the other stands by.',
    how: 'Both are powered from their engine\'s ECU bus; ECU B can also be supplied from the opposite ECU bus. See the Powerplant tab for how they control the engine.',
    notes: [] },
);

// ------------------------------------------------------------------ failures (Failures mode)
meta.failures = [
  {
    id: 'da42-alt-l', title: 'Left alternator failure', system: 'da42-elec', group: 'Electrical',
    setup: { ...IN_FLIGHT }, flags: ['fail.alt.l'],
    summary: 'The left alternator stops producing. L ALTN FAIL caution. The right alternator now feeds both main buses through the battery bus, and the left ECU bus moves to the main bus.',
    effects: (c) => [
      eff('Left alternator', c.elec.altGen[0]),
      eff('Right alternator', c.elec.altGen[1]),
      eff(`Left main bus ${c.elec.busV[0] ? `(${fmt1(c.elec.busV[0])} V)` : ''}`, c.elec.mainPow[0]),
      eff('Right main bus', c.elec.mainPow[1]),
      eff('Battery not discharging', !c.elec.discharging),
      eff(`Left ECU bus (from ${c.elec.ecuSrc[0] || 'nothing'})`, c.elec.ecuBus[0]),
      note('Switch ALT L OFF on the schematic, as the checklist asks: the caution logic follows the switch.'),
    ],
    know: [
      'In icing conditions, leave the icing area as soon as practicable.',
      'Alternator on the affected side OFF, monitor the bus voltage, and reduce the electrical load.',
      'If the other alternator fails too, continue with the both-alternators-failed procedure.',
      ref('L/R ALTN FAIL (abnormal)'),
    ],
  },
  {
    id: 'da42-alt-dual', title: 'Both alternators fail (battery only)', system: 'da42-elec', group: 'Electrical',
    setup: { ...IN_FLIGHT }, flags: ['fail.alt.l', 'fail.alt.r'],
    summary: 'Both alternators fail. L and R ALTN FAIL. Everything now runs from the battery, which discharges (sped up here); L and R VOLTS LOW follow as the voltage drops.',
    effects: (c) => [
      eff('Left alternator', c.elec.altGen[0]),
      eff('Right alternator', c.elec.altGen[1]),
      eff(`Battery bus ${c.elec.battBus ? `(${fmt1(c.elec.battVolts)} V, ${pct(c.s['elec.soc'])})` : ''}`, c.elec.battBus),
      eff('Battery not discharging', !c.elec.discharging),
      eff('Main buses above 20 V (G1000, most loads)', c.elec.mainPow[0] && c.elec.mainPow[1]),
      eff('Essential bus (PFD, AHRS, ADC, COM 1)', c.elec.ess),
      eff(`ECU buses (L ${c.elec.ecuSrc[0] || 'none'} · R ${c.elec.ecuSrc[1] || 'none'})`, c.elec.ecuBus[0] && c.elec.ecuBus[1]),
      note('Shed the load on the schematic: AVIONIC MASTER OFF, both ALT switches OFF, lights and pitot heat OFF.'),
    ],
    know: [
      'Reduce all electrical equipment to a minimum: avionic master OFF, both alternators OFF, transponder to STBY, pitot and stall heat OFF, all lights OFF.',
      'Gear DOWN, and once it is down and locked pull the manual gear extension handle.',
      'Expect the battery to last about 30 minutes, and expect the engines to stop after that (the AE300 needs electrical power): land as soon as possible.',
      ref('Both alternators failed (abnormal)'),
    ],
  },
];

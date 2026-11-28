// DA42 NG landing gear and brakes: the electrically driven hydraulic power pack (pump, pressure
// switch, gas accumulator), solenoid selector valve, the three gear actuators with spring-assisted
// downlocks, position lights and gear warning, the emergency extension handle (releases the hydraulic
// pressure so the gear free-falls) and the hydraulic toe brakes with the parking brake valve.
// Simplified study model: logic follows the published descriptions; pressures are shown as a
// percentage of normal and the pump cycles faster than in reality.
import { clamp01, pct, eff, note, IN_FLIGHT, ref } from './common.js';

const CUT_IN = 0.75; // pressure switch: pump starts below this fraction of normal pressure
const CUT_OUT = 1.0;

export const meta = {
  categories: [{ id: 'da42sys-gear', label: 'Landing Gear & Brakes' }],
  labels: { 'gear.horn': ['GEAR WARNING', 'red'], 'gear.pump': ['HYD PUMP RUNNING', 'amber'] },
  normal: { gearLever: 'UP', 'gear.emerg': false, 'hyd.press': 1, parkBrake: false, 'fail.hyd.pump': false },
  scenario: [],
  schematics: [],
  parts: [],
};

export function create(ctx) {
  let pumpOn = false;
  let lastPos = null;
  let brakeT = 0;

  function model(S, api) {
    const el = ctx.elec(S);
    const powered = el.mainPow[0] || el.mainPow[1];
    const emerg = !!S['gear.emerg'];
    const failed = !!S['fail.hyd.pump'];
    const pumpAvail = powered && !emerg && !failed;
    const press = S['hyd.press'];
    const pos = api ? api.gearPos : (S.gearLever === 'UP' ? 1 : 0);
    const lever = S.gearLever;
    const down = pos <= 0.0001, up = pos >= 0.9999;
    const lowPower = (S.power1 ?? 1) < 0.2 || (S.power2 ?? 1) < 0.2;
    const horn = !S.onGround && !down && (S.flapLever === 'LDG' || lowPower);
    const lights = el.ess || el.mainPow[0];
    const moving = !down && !up;
    return {
      powered, emerg, failed, pumpAvail, pumpRun: pumpOn && pumpAvail, press, pos, lever, down, up, moving,
      retractOK: pumpAvail && press > 0.15,
      state: down ? 'DOWN & LOCKED' : up ? 'UP · HELD BY PRESSURE' : emerg ? 'FREE FALL' : 'IN TRANSIT',
      horn, hornWhy: S.flapLever === 'LDG' ? 'FLAPS LDG' : lowPower ? 'POWER < 20 %' : '',
      green: lights && down, red: lights && (moving || (lever === 'UP' && !up) || (lever === 'DN' && !down)),
      squat: !!S.onGround, park: !!S.parkBrake, braking: brakeT > 0 || !!S.parkBrake,
    };
  }

  const ext = {
    id: 'hydgear',
    model,
    state: { 'gear.emerg': false, 'hyd.press': 1, 'gear.retract': true, 'fail.hyd.pump': false },
    set(key, value, api) {
      const S = api.state;
      if (key === 'gear.emergReset') { // simulator reset (Failures mode), not a cockpit control
        S['gear.emerg'] = false;
        return { ok: true };
      }
      if (key === 'gear.emerg') {
        if (!value && !S['gear.emerg']) return { ok: true };
        if (!value) {
          if (!S.onGround) return api.deny('Leave the emergency gear handle pulled for the rest of the flight. It is reset on the ground, as the AFM and maintenance require.');
          S['gear.emerg'] = false;
          return { ok: true };
        }
        if (S.onGround) return api.deny('The gear is already down and locked on the ground. Emergency extension is an in-flight procedure (and is not practised for real in the aircraft).');
        S['gear.emerg'] = true;
        if (S.gearLever !== 'DN') api.set('gearLever', 'DN');
        api.emit({ type: 'info', message: 'Emergency gear extension: with the gear lever DOWN, pulling the handle shuts off the pump and opens the emergency valve. Hydraulic pressure goes back to the reservoir and the gear falls by gravity, helped by springs, into the downlocks. Check three green (moderate yaw or pitch can help a leg lock), per the AFM.' });
        return { ok: true };
      }
      if (key === 'act.brakes') {
        brakeT = 1.6;
        api.emit({ type: 'info', message: S.onGround ? 'Toe brakes pressed: each pedal drives a master cylinder that sends brake fluid to that side\'s wheel brake (differential braking for steering).' : 'Toe brakes in flight: not used, except as the AFM says after gear retraction.' });
        return { ok: true };
      }
      if (key === 'gearLever' && value === 'UP' && !S.onGround) {
        const m = model(S, api);
        if (!m.retractOK) api.emit({ type: 'info', message: m.emerg ? 'The emergency extension valve is open: the gear can\'t be retracted.' : 'No hydraulic pump available (failed or unpowered): the gear stays down. GEAR UNSAFE shows a disagreement with the lever.' });
        return undefined;
      }
      if (key === 'onGround' && value === false) S['gear.emerg'] = false;
      return undefined;
    },
    update(dt, api) {
      const S = api.state;
      brakeT = Math.max(0, brakeT - dt);
      const m = model(S, api);
      // pressure switch hysteresis
      if (m.press < CUT_IN) pumpOn = true;
      if (m.press >= CUT_OUT) pumpOn = false;
      let p = m.press;
      const pos = api.gearPos;
      if (lastPos !== null && !m.emerg) p -= Math.abs(pos - lastPos) * 0.55; // gear travel uses accumulator fluid
      lastPos = pos;
      if (pumpOn && m.pumpAvail) p += 0.5 * dt;
      if (m.emerg) p -= 1.5 * dt; // pressure released to the reservoir
      S['hyd.press'] = clamp01(p);
      S['gear.retract'] = m.pumpAvail && S['hyd.press'] > 0.15;
    },
    compute(S, out, api) { return model(S, api); },
    ann(r) { return { 'gear.horn': r.horn, 'gear.pump': r.pumpRun }; },
  };
  ctx.gear = model;
  return ext;
}

// ------------------------------------------------------------------ schematic
const H = (c) => c.hydgear;

meta.schematics.push({
  id: 'da42-gear', category: 'da42sys-gear', title: 'Gear & Brakes', color: 'gear',
  intro: 'An electric pump keeps the hydraulic accumulator charged; solenoid valves selected by the gear lever drive the three actuators. The gear is held up by hydraulic pressure and extends with gravity and springs. Toe brakes are independent hydraulic master cylinders. Click the lever, handle, brakes or parking brake.',
  nodes: [
    { id: 'res', kind: 'tank', label: 'RESERVOIR', x: 40, y: 24, w: 200, h: 50, part: 'da42sys-gear-powerpack', active: (c) => H(c).pumpRun || H(c).emerg },
    { id: 'acc', kind: 'box', label: 'ACCUMULATOR', x: 270, y: 28, w: 190, h: 46, part: 'da42sys-gear-powerpack', active: (c) => H(c).press > 0.15, status: (c) => `${pct(H(c).press)} PRESSURE` },
    { id: 'pump', kind: 'pump', label: 'HYD PUMP', x: 140, y: 135, r: 28, part: 'da42sys-gear-powerpack', active: (c) => H(c).pumpRun,
      status: (c) => (H(c).failed ? 'FAILED' : H(c).emerg ? 'SHUT OFF' : !H(c).powered ? 'NO POWER' : H(c).pumpRun ? 'RUNNING' : 'STANDBY') },
    { id: 'psw', kind: 'box', label: 'PRESSURE SWITCH', x: 270, y: 112, w: 190, h: 46, part: 'da42sys-gear-powerpack', active: (c) => H(c).pumpRun,
      status: (c) => (H(c).press < CUT_IN ? 'PUMP DEMAND' : 'SATISFIED') },
    { id: 'valve', kind: 'box', label: 'GEAR SELECTOR VALVE (SOLENOIDS)', x: 40, y: 230, w: 420, h: 46, part: 'da42sys-gear-actuators', active: (c) => H(c).press > 0.15 && !H(c).emerg,
      status: (c) => (H(c).emerg ? 'EMERGENCY · OPEN TO RESERVOIR' : H(c).lever === 'UP' ? 'UP SELECTED' : 'DOWN SELECTED') },
    { id: 'lever', kind: 'box', label: 'GEAR LEVER', x: 520, y: 230, w: 200, h: 46, part: 'da42sys-gear-indication', active: (c) => H(c).lever === 'DN', control: { key: 'gearLever', type: 'cycle', values: ['UP', 'DN'] }, status: (c) => (H(c).lever === 'DN' ? 'DOWN' : 'UP') },
    { id: 'emerg', kind: 'box', label: 'EMERG GEAR', x: 760, y: 230, w: 200, h: 46, part: 'da42sys-gear-emergency', active: (c) => H(c).emerg, control: { key: 'gear.emerg', type: 'toggle', on: 'PULLED', off: 'STOWED' } },
    ...[['N', 'NOSE GEAR', 40], ['L', 'LEFT MAIN', 185], ['R', 'RIGHT MAIN', 330]].map(([k, l, x]) => ({
      id: `act${k}`, kind: 'box', label: l, x, y: 330, w: 130, h: 46, part: 'da42sys-gear-actuators', active: (c) => H(c).down || H(c).up || H(c).moving,
      status: (c) => (H(c).down ? 'DOWN LOCKED' : H(c).up ? 'UP' : 'MOVING'),
    })),
    { id: 'lights', kind: 'box', label: 'POSITION LIGHTS', x: 520, y: 330, w: 200, h: 46, part: 'da42sys-gear-indication', active: (c) => H(c).green,
      status: (c) => (H(c).green ? '3 GREEN' : H(c).red ? 'RED · UNSAFE' : H(c).up ? 'ALL OUT (UP)' : 'NO POWER') },
    { id: 'horn', kind: 'box', label: 'GEAR WARNING', x: 760, y: 330, w: 200, h: 46, part: 'da42sys-gear-indication', active: (c) => H(c).horn, status: (c) => (H(c).horn ? `ALARM · ${H(c).hornWhy}` : 'SILENT') },
    { id: 'squat', kind: 'box', label: 'SQUAT SWITCH', x: 760, y: 400, w: 200, h: 40, part: 'da42sys-gear-indication', active: (c) => H(c).squat, status: (c) => (H(c).squat ? 'ON GROUND' : 'AIRBORNE') },
    { id: 'hdr', kind: 'label', label: 'WHEEL BRAKES', x: 40, y: 478 },
    { id: 'toe', kind: 'box', label: 'TOE BRAKES', x: 40, y: 494, w: 200, h: 46, part: 'da42sys-gear-brakes', active: (c) => H(c).braking, control: { key: 'act.brakes', type: 'action' }, status: () => 'PRESS' },
    { id: 'mcyl', kind: 'box', label: 'MASTER CYLINDERS', x: 270, y: 494, w: 190, h: 46, part: 'da42sys-gear-brakes', active: (c) => H(c).braking, status: (c) => (H(c).braking ? 'PRESSURE' : '') },
    { id: 'park', kind: 'box', label: 'PARKING BRAKE', x: 520, y: 494, w: 200, h: 46, part: 'da42sys-gear-parking', active: (c) => H(c).park, control: { key: 'parkBrake', type: 'toggle', on: 'SET', off: 'RELEASED' } },
    { id: 'wb', kind: 'box', label: 'MAIN WHEEL BRAKES', x: 760, y: 494, w: 200, h: 46, part: 'da42sys-gear-brakes', active: (c) => H(c).braking, status: (c) => (H(c).park ? 'HELD (PARKED)' : H(c).braking ? 'APPLIED' : 'RELEASED') },
    { id: 'aUnsafe', kind: 'annun', label: 'GEAR UNSAFE', x: 40, y: 590, w: 200, h: 30, part: 'da42sys-gear-indication', active: (c) => H(c).red },
    { id: 'aCheck', kind: 'annun', label: 'CHECK GEAR', x: 270, y: 590, w: 190, h: 30, part: 'da42sys-gear-indication', active: (c) => H(c).horn },
  ],
  lines: [
    { pts: [[140, 74], [140, 107]], live: (c) => H(c).pumpRun },
    { pts: [[168, 135], [250, 135], [250, 51], [270, 51]], live: (c) => H(c).pumpRun },
    { pts: [[250, 135], [270, 135]], live: (c) => H(c).pumpRun },
    { pts: [[365, 158], [365, 230]], live: (c) => H(c).press > 0.15 && !H(c).emerg },
    { pts: [[105, 276], [105, 330]], live: (c) => H(c).moving || (H(c).up && H(c).press > 0.15) },
    { pts: [[250, 276], [250, 330]], live: (c) => H(c).moving || (H(c).up && H(c).press > 0.15) },
    { pts: [[395, 276], [395, 330]], live: (c) => H(c).moving || (H(c).up && H(c).press > 0.15) },
    // return to the reservoir (gear extending, emergency release)
    { pts: [[40, 253], [22, 253], [22, 49], [40, 49]], live: (c) => H(c).emerg || (H(c).moving && H(c).lever === 'DN') },
    // gear lever (electrical) and emergency handle (mechanical) to the valve block
    { pts: [[520, 253], [460, 253]], live: (c) => H(c).powered, kind: 'tie' },
    { pts: [[860, 276], [860, 300], [440, 300], [440, 276]], live: (c) => H(c).emerg, kind: 'tie' },
    // brakes
    { pts: [[240, 517], [270, 517]], live: (c) => H(c).braking },
    { pts: [[460, 517], [520, 517]], live: (c) => H(c).braking },
    { pts: [[720, 517], [760, 517]], live: (c) => H(c).braking },
  ],
});

meta.parts.push(
  { id: 'da42sys-gear-powerpack', category: 'da42sys-gear', name: 'Hydraulic Power Pack', where: 'Fuselage, near the main gear · pump, reservoir, accumulator',
    what: 'A self-contained unit: an electric motor-driven pump, a fluid reservoir, a gas-charged accumulator and a pressure switch.',
    how: 'The pump runs only when the pressure switch sees the pressure fall below its set value; the accumulator stores pressure so the pump doesn\'t cycle constantly. Pressure is used both to move the gear and to hold it up.',
    notes: [
      'The pump needs aircraft electrical power: after a total electrical failure, or with a failed pump (fail.hyd.pump), the gear cannot be retracted, but it can always be extended.',
      'Here pressure is shown as a percentage of normal and the pump recharges faster than in reality.',
    ] },
  { id: 'da42sys-gear-actuators', category: 'da42sys-gear', name: 'Gear Actuators, Locks & Selector Valve', where: 'Each gear leg · valve block on the power pack',
    what: 'A hydraulic actuator on each of the three legs, controlled by solenoid valves that the gear lever selects.',
    how: 'UP: pressure retracts the gear and holds it up. DOWN: the gear extends with hydraulic pressure, gravity and springs, and spring-loaded downlocks lock each leg. Normal extension takes about 6 to 10 seconds.',
    notes: ['A squat switch prevents retraction on the ground.', 'Gear speed limits (retraction and extension) are in the AFM.'] },
  { id: 'da42sys-gear-emergency', category: 'da42sys-gear', name: 'Emergency Gear Extension', where: 'Red handle below the instrument panel',
    what: 'Extends the gear when the hydraulic system or the pump fails.',
    how: 'With the gear lever DOWN, pulling the handle opens an emergency valve (and a micro switch shuts the pump off). The pressure holding the gear up goes back to the reservoir and the gear falls by gravity, helped by springs, into the downlocks.',
    notes: [
      'Moderate yaw or pitch inputs can help a reluctant leg lock. Confirm three green.',
      'Not practised for real in the aircraft. Once pulled, it stays pulled until reset on the ground.',
    ] },
  { id: 'da42sys-gear-indication', category: 'da42sys-gear', name: 'Gear Indication & Warning', where: 'Gear lever panel · G1000 CAS',
    what: 'Three green lights for down and locked, a red GEAR UNSAFE light, and an aural gear warning with the CHECK GEAR alert.',
    how: 'Red shows a leg in transit or disagreeing with the lever. The warning sounds with the gear not down and either a power lever below about 20 % or the flaps at LDG.',
    notes: ['Test the gear warning during the preflight checks per the AFM.', 'A one-engine approach with the dead engine\'s lever at idle also triggers the warning here.'] },
  { id: 'da42sys-gear-brakes', category: 'da42sys-gear', name: 'Hydraulic Toe Brakes', where: 'Rudder pedals · main wheels',
    what: 'Independent hydraulic disc brakes on the two main wheels, separate from the gear hydraulics.',
    how: 'Pressing the top of a pedal drives a master cylinder that sends fluid to that side\'s brake, so braking can also steer the aircraft on the ground (the nose wheel castors).',
    notes: ['Check the brakes as soon as the aircraft starts to taxi.'] },
  { id: 'da42sys-gear-parking', category: 'da42sys-gear', name: 'Parking Brake Valve', where: 'Handle below the instrument panel',
    what: 'A valve in the brake lines that traps pressure to hold the brakes on.',
    how: 'Press the toe brakes, then set the parking brake: the valve closes and keeps the pressure in the wheel brakes. Released by pressing the pedals and pushing the handle back.',
    notes: ['It is released automatically here when you switch to Flight.'] },
);

// ------------------------------------------------------------------ failures (Failures mode)
meta.failures = [
  {
    id: 'da42-hyd-takeoff', title: 'Hydraulic pump failure after takeoff (gear won\'t retract)', system: 'da42-gear', group: 'Landing Gear',
    setup: { ...IN_FLIGHT, gearLever: 'DN' }, flags: ['fail.hyd.pump'],
    summary: 'Just after takeoff the electric hydraulic pump fails with the gear still down. Without the pump the gear can\'t be retracted, but it stays down and locked.',
    effects: (c) => [
      eff('Hydraulic pump available', c.hydgear.pumpAvail),
      eff('Gear can be retracted', c.hydgear.retractOK),
      eff(`Gear ${c.hydgear.state}`, c.hydgear.down),
      note('Select gear UP on the scenario bar: nothing moves, and GEAR UNSAFE shows the lever disagreement.'),
    ],
    know: [
      'Hydraulic pump failure (or a pump that runs continuously): check the gear indication lights and prepare for a manual gear extension.',
      'If GEAR UNSAFE stays on for more than 20 seconds: at most 152 KIAS (110 KIAS in cold temperatures) and recycle the gear selector. If retraction still fails, consider continuing with the gear down.',
      'Flying with the gear down costs climb performance, which matters most on one engine.',
      ref('Hydraulic pump failure (abnormal) and landing gear unsafe warning'),
    ],
  },
  {
    id: 'da42-hyd-cruise', title: 'Hydraulic pump failure in cruise (manual extension)', system: 'da42-gear', group: 'Landing Gear',
    setup: { ...IN_FLIGHT }, flags: ['fail.hyd.pump'],
    summary: 'In cruise the hydraulic pump fails with the gear up. Pressure still holds the gear up for now. For landing, extend it with the manual extension handle.',
    effects: (c) => [
      eff('Hydraulic pump available', c.hydgear.pumpAvail),
      eff(`Gear ${c.hydgear.state}`, c.hydgear.up || c.hydgear.down),
      eff('Three green', c.hydgear.green),
      eff('Manual extension handle pulled', c.hydgear.emerg),
      note('Pull the emergency gear handle on the schematic and watch the gear free-fall into the downlocks.'),
    ],
    know: [
      'Manual extension: at most 152 KIAS, test the gear indicator lights, check the electric master ON, the bus voltage and the circuit breaker.',
      'Gear selector DOWN, then pull the manual extension handle.',
      'If necessary slow to 110 KIAS or less and apply moderate yaw to help a leg lock, then check three greens.',
      'Once the handle is pulled the gear stays down: it can\'t be retracted again in flight.',
      ref('Manual extension of landing gear (emergency)'),
    ],
  },
];

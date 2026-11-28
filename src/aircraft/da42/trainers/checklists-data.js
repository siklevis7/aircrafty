// DA42 NG normal checklists for the checklist trainer, condensed for study from the DA42 NG / -VI
// operator checklist and the AFM (chapter 4A). Item order follows the checklist; items the model
// can't show (documents, briefings, tests) are ticked by hand. The approved AFM and the operator's
// checklist always govern: switch names and items vary between serial numbers and installations.
//
// Item: { t: item, v: required state, check?(S, sys) -> bool (live tick from the aircraft),
//         set?: settings applied by "Do it", note?: extra hint }
// Checklist: { id, title, phase, setup: steps applied by "Set up aircraft" (settings objects or
//              'settle'), items }

const both = (k, v) => (S) => S[`${k}1`] === v && S[`${k}2`] === v;
const off = (...keys) => (S) => keys.every((k) => !S[k]);
const on = (...keys) => (S) => keys.every((k) => !!S[k]);
const LIGHTS = ['light.landing', 'light.taxi', 'light.nav', 'light.strobe'];
const gearDown = (S, sys) => S.gearLever === 'DN' && sys.panel().gear.pos <= 0.0001;
const doorsShut = off('canopy', 'rearDoor', 'noseBaggage');

// aircraft states the "Set up aircraft" buttons start from
const GROUND = [{ gearLever: 'DN', flapLever: 'UP' }, 'settle', { onGround: true }];
const COLD = [...GROUND, {
  engMaster1: false, engMaster2: false, engines: false, 'elec.avionics': false, 'elec.master': false,
  fuelSel1: 'OFF', fuelSel2: 'OFF', fuelPump1: false, fuelPump2: false, power1: 0, power2: 0, parkBrake: false,
  pitotHeat: false, altStatic: false, altAir1: false, altAir2: false, 'elec.alt1': true, 'elec.alt2': true,
  voter1: 'AUTO', voter2: 'AUTO', 'elec.emergency': false, 'gear.emergReset': true,
  'light.landing': false, 'light.taxi': false, 'light.nav': false, 'light.strobe': false, canopy: false, rearDoor: false, noseBaggage: false,
}];
const RUNNING = [...GROUND, {
  'elec.master': true, fuelSel1: 'ON', fuelSel2: 'ON', engMaster1: true, engMaster2: true, engines: true, power1: 0, power2: 0,
  'light.strobe': true, fuelPump1: false, fuelPump2: false, canopy: false, rearDoor: false, noseBaggage: false,
}];
const FLYING = [{ flapLever: 'UP' }, { onGround: false, engines: true, 'elec.master': true, 'elec.avionics': true, fuelSel1: 'ON', fuelSel2: 'ON', power1: 0.92, power2: 0.92 }];

export const checklists = [
  {
    id: 'before-start', phase: 'Before flight', title: 'Check before engine start',
    setup: COLD,
    items: [
      { t: 'Preflight check', v: 'COMPLETED' },
      { t: 'Baggage and tow bar', v: 'SECURED' },
      { t: 'AUX fuel pumps (if fitted)', v: 'OFF', check: off('fuel.xfer1', 'fuel.xfer2'), set: { 'fuel.xfer1': false, 'fuel.xfer2': false } },
      { t: 'Fuel selectors (2)', v: 'ON, guard closed', check: both('fuelSel', 'ON'), set: { fuelSel1: 'ON', fuelSel2: 'ON' } },
      { t: 'Power levers (2)', v: 'IDLE', check: (S) => S.power1 <= 0.01 && S.power2 <= 0.01, set: { power1: 0, power2: 0 } },
      { t: 'Parking brake', v: 'SET', check: on('parkBrake'), set: { parkBrake: true } },
      { t: 'Alternate air', v: 'CLOSED', check: off('altAir1', 'altAir2'), set: { altAir1: false, altAir2: false } },
      { t: 'Fuel pumps (2)', v: 'OFF', check: off('fuelPump1', 'fuelPump2'), set: { fuelPump1: false, fuelPump2: false } },
      { t: 'Manual gear extension handle', v: 'PUSHED', check: off('gear.emerg') },
      { t: 'Gear selector', v: 'DOWN', check: (S) => S.gearLever === 'DN', set: { gearLever: 'DN' } },
      { t: 'Avionic master', v: 'OFF', check: off('elec.avionics'), set: { 'elec.avionics': false } },
      { t: 'Electric master', v: 'OFF', check: off('elec.master'), set: { 'elec.master': false } },
      { t: 'Engine masters (2)', v: 'OFF', check: off('engMaster1', 'engMaster2'), set: { engMaster1: false, engMaster2: false } },
      { t: 'Pitot heat', v: 'OFF', check: off('pitotHeat'), set: { pitotHeat: false } },
      { t: 'Alternate static', v: 'CLOSED', check: off('altStatic'), set: { altStatic: false } },
      { t: 'Alternators (2)', v: 'ON', check: on('elec.alt1', 'elec.alt2'), set: { 'elec.alt1': true, 'elec.alt2': true } },
      { t: 'VOTER switches (2)', v: 'AUTO', check: both('voter', 'AUTO'), set: { voter1: 'AUTO', voter2: 'AUTO' } },
      { t: 'All light switches', v: 'OFF', check: off(...LIGHTS), set: Object.fromEntries(LIGHTS.map((k) => [k, false])) },
      { t: 'Emergency switch', v: 'OFF, guarded', check: off('elec.emergency'), set: { 'elec.emergency': false } },
      { t: 'ELT', v: 'ARMED' },
      { t: 'Circuit breakers', v: 'CHECKED IN' },
      { t: 'Flap selector', v: 'UP', check: (S) => S.flapLever === 'UP', set: { flapLever: 'UP' } },
      { t: 'Electric master', v: 'ON', check: on('elec.master'), set: { 'elec.master': true }, note: 'With external power: propeller area clear and external power connected first.' },
      { t: 'Rudder pedals, flight controls, trims', v: 'ADJUSTED / CHECKED' },
      { t: 'Gear warning and lights, fire detector', v: 'TEST' },
      { t: 'Flaps full travel (LDG, then UP)', v: 'CHECKED' },
      { t: 'Variable elevator stop', v: 'CHECKED', note: 'Stick aft and hold: the stop limit moves as the power levers go to MAX and back to IDLE.' },
      { t: 'Passengers and seat belts', v: 'BRIEFED / FASTENED' },
      { t: 'Rear door', v: 'CLOSED and LATCHED', check: off('rearDoor'), set: { rearDoor: false } },
      { t: 'Front canopy', v: 'POSITION 1 or 2', note: 'Cooling-gap positions; closed and latched before takeoff.' },
      { t: 'G1000, MFD engine page, fuel quantity and temperature', v: 'CHECKED', check: on('elec.master') },
      { t: 'Start key', v: 'INSERTED' },
      { t: 'Strobe (ACL)', v: 'ON', check: on('light.strobe'), set: { 'light.strobe': true } },
    ],
  },
  {
    id: 'engine-start', phase: 'Before flight', title: 'Engine start',
    setup: [...COLD, { 'elec.master': true, fuelSel1: 'ON', fuelSel2: 'ON', parkBrake: true, 'light.strobe': true }],
    items: [
      { t: 'Propeller area', v: 'CLEAR' },
      { t: 'LEFT engine master', v: 'ON', check: on('engMaster1'), set: { engMaster1: true }, note: 'Normal sequence: left engine first.' },
      { t: 'Annunciations and engine instruments', v: 'CHECKED' },
      { t: 'Glow indication', v: 'OFF' },
      { t: 'Start key', v: 'START (left engine running)', check: on('eng1'), set: { startKey: true } },
      { t: 'Oil pressure', v: 'OUT OF THE RED WITHIN 3 s' },
      { t: 'Voltage and electrical load', v: 'CHECKED' },
      { t: 'RIGHT engine master', v: 'ON', check: on('engMaster2'), set: { engMaster2: true } },
      { t: 'Start key', v: 'START (right engine running)', check: on('eng2'), set: { startKey: true } },
      { t: 'Annunciations and engine instruments', v: 'CHECKED' },
    ],
  },
  {
    id: 'after-start', phase: 'Before flight', title: 'Check after engine start',
    setup: [...RUNNING, { parkBrake: true, 'elec.avionics': false, pitotHeat: false }],
    items: [
      { t: 'Oil pressure, RPM about 710', v: 'CHECKED' },
      { t: 'Fuel pumps (2)', v: 'CHECK OFF', check: off('fuelPump1', 'fuelPump2'), set: { fuelPump1: false, fuelPump2: false } },
      { t: 'Fuel selectors (2)', v: 'CROSSFEED CHECKED', note: 'One selector at a time to CROSSFEED and back: never both at once.' },
      { t: 'Pitot heat', v: 'ON, caution and amps checked', check: on('pitotHeat'), set: { pitotHeat: true } },
      { t: 'Pitot heat', v: 'OFF', check: off('pitotHeat'), set: { pitotHeat: false } },
      { t: 'Avionic master', v: 'ON', check: on('elec.avionics'), set: { 'elec.avionics': true } },
      { t: 'FMS setup and autopilot test', v: 'COMPLETED' },
      { t: 'Position lights', v: 'ON as required' },
      { t: 'Fuel selectors (2)', v: 'ON', check: both('fuelSel', 'ON'), set: { fuelSel1: 'ON', fuelSel2: 'ON' } },
      { t: 'Altimeters, standby horizon, transponder', v: 'SET / CHECKED' },
      { t: 'Engine temperatures', v: 'CHECKED', note: 'Power at most 50 % until the engine temperatures are in the green.' },
      { t: 'Parking brake', v: 'RELEASED', check: off('parkBrake'), set: { parkBrake: false } },
    ],
  },
  {
    id: 'before-takeoff', phase: 'Before flight', title: 'Before takeoff check',
    setup: [...RUNNING, { 'elec.avionics': true, parkBrake: false }],
    items: [
      { t: 'Parking brake', v: 'SET', check: on('parkBrake'), set: { parkBrake: true } },
      { t: 'Seat belts, backrests', v: 'FASTENED / UPRIGHT' },
      { t: 'Rear door, canopy, front baggage doors', v: 'CLOSED and LATCHED', check: doorsShut, set: { canopy: false, rearDoor: false, noseBaggage: false } },
      { t: 'Door warning', v: 'OFF', check: doorsShut },
      { t: 'Electric elevator trim', v: 'CHECKED, T/O SET' },
      { t: 'Fuel selectors (2)', v: 'CHECKED ON', check: both('fuelSel', 'ON'), set: { fuelSel1: 'ON', fuelSel2: 'ON' } },
      { t: 'Flaps', v: 'UP (short field: APP)', check: (S) => S.flapLever === 'UP' || S.flapLever === 'APP', set: { flapLever: 'UP' } },
      { t: 'Flight controls', v: 'CHECKED' },
      { t: 'Power levers (2)', v: 'IDLE', check: (S) => S.power1 <= 0.01 && S.power2 <= 0.01, set: { power1: 0, power2: 0 } },
      { t: 'Engine instruments', v: 'CHECKED (green before the ECU test)' },
      { t: 'VOTER switches and ECU test (both engines)', v: 'PERFORMED', note: 'VOTER A, AUTO, B, AUTO; then hold each ECU TEST button: ECU A/B FAIL cautions come on, the propellers cycle, the cautions go out.' },
      { t: 'Pitot heat, ice protection', v: 'AS REQUIRED' },
      { t: 'Fuel pumps (2)', v: 'ON', check: on('fuelPump1', 'fuelPump2'), set: { fuelPump1: true, fuelPump2: true } },
      { t: 'Parking brake', v: 'RELEASED', check: off('parkBrake'), set: { parkBrake: false } },
      { t: 'Line up: landing light', v: 'ON', check: on('light.landing'), set: { 'light.landing': true } },
    ],
  },
  {
    id: 'after-takeoff', phase: 'In flight', title: 'After takeoff and climb',
    setup: [...FLYING, { gearLever: 'DN', fuelPump1: true, fuelPump2: true, 'light.landing': true }],
    items: [
      { t: 'Landing gear (positive climb)', v: 'UP', check: (S) => S.gearLever === 'UP', set: { gearLever: 'UP' } },
      { t: 'Alternate air', v: 'OPEN in rain, snow or visible moisture' },
      { t: 'Flaps (safe altitude)', v: 'UP', check: (S) => S.flapLever === 'UP', set: { flapLever: 'UP' } },
      { t: 'Climb power', v: '92 %', check: (S) => Math.abs(S.power1 - 0.92) < 0.03 && Math.abs(S.power2 - 0.92) < 0.03, set: { power1: 0.92, power2: 0.92 } },
      { t: 'Fuel pumps (2)', v: 'OFF', check: off('fuelPump1', 'fuelPump2'), set: { fuelPump1: false, fuelPump2: false } },
      { t: 'Landing light', v: 'OFF', check: off('light.landing'), set: { 'light.landing': false } },
    ],
  },
  {
    id: 'approach', phase: 'In flight', title: 'Descent and approach check',
    setup: [...FLYING, { gearLever: 'UP', power1: 0.6, power2: 0.6, fuelPump1: false, fuelPump2: false, 'light.landing': false }],
    items: [
      { t: 'Landing data, altimeters, COM / NAV / FMS', v: 'RECEIVED / SET' },
      { t: 'Harnesses, backrests', v: 'FASTENED / UPRIGHT' },
      { t: 'Parking brake', v: 'CHECKED RELEASED', check: off('parkBrake'), set: { parkBrake: false } },
      { t: 'Rudder trim', v: 'AS REQUIRED' },
      { t: 'Gear warning and lights', v: 'TEST' },
      { t: 'Landing light', v: 'ON', check: on('light.landing'), set: { 'light.landing': true } },
      { t: 'Fuel selectors (2)', v: 'CHECKED ON', check: both('fuelSel', 'ON'), set: { fuelSel1: 'ON', fuelSel2: 'ON' }, note: 'One engine out: only the good engine\'s selector and fuel pump.' },
      { t: 'Fuel pumps (2)', v: 'ON', check: on('fuelPump1', 'fuelPump2'), set: { fuelPump1: true, fuelPump2: true } },
    ],
  },
  {
    id: 'final', phase: 'In flight', title: 'Final check',
    setup: [...FLYING, { gearLever: 'UP', flapLever: 'APP', power1: 0.4, power2: 0.4, fuelPump1: true, fuelPump2: true, 'light.landing': true, rudderTrim: 0.3 }],
    items: [
      { t: 'Flaps', v: 'LDG', check: (S) => S.flapLever === 'LDG', set: { flapLever: 'LDG' }, note: 'VFE LDG 113 KIAS (AFM).' },
      { t: 'Gear', v: 'DOWN, 3 GREENS', check: gearDown, set: { gearLever: 'DN' } },
      { t: 'Rudder trim', v: 'NEUTRAL', check: (S) => Math.abs(S.rudderTrim || 0) < 0.05, set: { rudderTrim: 0 } },
    ],
  },
  {
    id: 'after-landing', phase: 'After flight', title: 'After landing check',
    setup: [...RUNNING, { 'elec.avionics': true, flapLever: 'LDG', fuelPump1: true, fuelPump2: true, pitotHeat: true, 'light.landing': true, altAir1: true, altAir2: true }],
    items: [
      { t: 'Alternate air', v: 'CLOSED', check: off('altAir1', 'altAir2'), set: { altAir1: false, altAir2: false } },
      { t: 'Pitot heat', v: 'OFF', check: off('pitotHeat'), set: { pitotHeat: false } },
      { t: 'Flaps', v: 'UP', check: (S) => S.flapLever === 'UP', set: { flapLever: 'UP' } },
      { t: 'Fuel pumps (2)', v: 'OFF', check: off('fuelPump1', 'fuelPump2'), set: { fuelPump1: false, fuelPump2: false } },
      { t: 'De-ice systems', v: 'OFF', check: (S) => !S['ice.mode'] || S['ice.mode'] === 'OFF', set: { 'ice.mode': 'OFF' } },
      { t: 'Landing / taxi light', v: 'AS REQUIRED' },
    ],
  },
  {
    id: 'parking', phase: 'After flight', title: 'Parking check',
    setup: [...RUNNING, { 'elec.avionics': true, parkBrake: false, 'light.nav': true, 'light.taxi': true, power1: 0.1, power2: 0.1 }],
    items: [
      { t: 'Parking brake', v: 'SET', check: on('parkBrake'), set: { parkBrake: true } },
      { t: 'Power levers (2)', v: 'AT MOST 10 % FOR 1 MIN', check: (S) => S.power1 <= 0.1 && S.power2 <= 0.1, set: { power1: 0, power2: 0 } },
      { t: 'ELT', v: 'CHECK NOT ACTIVATED' },
      { t: 'Total time in service (MFD engine page)', v: 'NOTED' },
      { t: 'Avionic master', v: 'OFF', check: off('elec.avionics'), set: { 'elec.avionics': false } },
      { t: 'Electrical consumers except strobe', v: 'OFF', check: off('light.landing', 'light.taxi', 'light.nav', 'pitotHeat'), set: { 'light.landing': false, 'light.taxi': false, 'light.nav': false, pitotHeat: false } },
      { t: 'Engine masters (2)', v: 'OFF', check: off('engMaster1', 'engMaster2'), set: { engMaster1: false, engMaster2: false } },
      { t: 'Strobe (ACL)', v: 'OFF', check: off('light.strobe'), set: { 'light.strobe': false } },
      { t: 'Electric master (engine indications X-ed out)', v: 'OFF', check: off('elec.master'), set: { 'elec.master': false } },
      { t: 'Interior light, start key', v: 'OFF / REMOVED' },
    ],
  },
];

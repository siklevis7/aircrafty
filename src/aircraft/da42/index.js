// Aircraft module contract (same shape as ../b738/index.js) for the Diamond DA42 NG.
// Part 1 provides the exterior model, study parts, walkaround and controls. Later modules plug in
// by adding these optional keys (main.js disables the matching tab while a key is absent):
//   flightDeck: { parts, categories, build(systems) -> { root, update, setNight }, camera }
//   cabin:      { parts, categories, build(systems) -> { root, update }, camera }
//   schematics: { systems, parts, categories, scenario }
//   failures:   { scenarios, normal, labels }   (needs schematics)
//   trainers:   [ ... ]
// System logic grows through createSystems(rig, extensions): see systems.js.
import { buildModel } from './model.js';
import { createSystems, controlPanel } from './systems.js';
import { parts, categories, meta } from './parts.js';
import { walkaround } from './walkaround.js';
import { fdParts, fdCategories } from './flightdeck-parts.js';
import { buildFlightDeck, flightDeckCamera } from './flightdeck.js';
import { createCockpitExtension } from './flightdeck-systems.js';
import { extMeta, createExtensions } from './ext/index.js';
import { trainers } from './trainers/index.js';

// Part 2: cockpit switches (masters, ENGINE MASTER/START, power levers, fuel selectors...) and the
// representative EIS / CAS data for the G1000 come from this extension.
// Part 3: system extensions in ./ext (electrical, fuel, powerplant, gear, ice, environment) add the
// Systems view schematics and feed the cockpit extension, which is computed after them.

export default {
  meta,
  parts,
  categories,
  controlPanel,
  walkaround,
  // Part 5: Training mode (normal checklists on the live aircraft)
  trainers,
  schematics: {
    systems: extMeta.schematics,
    parts: extMeta.parts,
    categories: extMeta.categories,
    scenario: extMeta.scenario,
  },
  // Part 4: failure scenarios contributed by the ext modules. Every DA42 scenario starts in flight,
  // so the normal configuration takes off first (flaps UP, both engines) before the ext normals
  // (which include gear UP, refused on the ground) are applied.
  failures: {
    scenarios: extMeta.failures,
    normal: { flapLever: 'UP', onGround: false, engines: true, 'gear.emergReset': true, ...extMeta.normal },
    labels: extMeta.labels,
  },
  flightDeck: {
    parts: fdParts,
    categories: fdCategories,
    build: (systems) => buildFlightDeck(systems),
    camera: flightDeckCamera,
  },
  build() {
    const { root, rig } = buildModel();
    // a fresh cockpit extension per build (its smoothed engine readings are per controller)
    const cockpit = createCockpitExtension();
    const systems = createSystems(rig, [...createExtensions(cockpit), cockpit]);
    return { root, systems };
  },
  camera: {
    home: { position: [10.5, 4.6, -12], target: [-1.0, 1.0, 0], fit: true },
    views: {
      'Three-quarter': { position: [10.5, 4.6, -12], target: [-1.0, 1.0, 0], fit: true },
      Front: { position: [13, 1.5, 0], target: [0, 1.1, 0], fit: true },
      Side: { position: [-1.3, 1.5, -16.5], target: [-1.3, 1.2, 0], fit: true },
      Top: { position: [-1.3, 25, -0.02], target: [-1.3, 1.0, 0], fit: true },
      Belly: { position: [2.5, -5, -6.5], target: [-0.8, 0.7, 0], fit: true },
      Tail: { position: [-12.5, 3.8, 6.5], target: [-4.0, 1.4, 0] },
      'Nose & canopy': { position: [6.2, 3.2, -4.6], target: [1.0, 1.2, 0] },
    },
    // A 13.4 m aircraft: closer zoom limits, nearer clip plane and tighter part focus than the 737.
    limits: { minDistance: 1.2, maxDistance: 75, near: 0.1, fov: 38 },
    focus: { scale: 1.9, add: 0.9, min: 1.6, max: 18 },
  },
};

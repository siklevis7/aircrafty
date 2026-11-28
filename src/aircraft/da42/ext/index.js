// Registry of the DA42 system extensions (Part 3), in compute order: later ones may read earlier
// results, and the cockpit extension (flightdeck-systems.js) runs after all of them.
import * as electrical from './electrical.js';
import * as fuel from './fuel.js';
import * as powerplant from './powerplant.js';
import * as gear from './gear.js';
import * as ice from './ice.js';
import * as environment from './environment.js';

const modules = [electrical, fuel, powerplant, gear, ice, environment];

const fromMeta = (key) => modules.flatMap((m) => m.meta[key] || []);
const mergeMeta = (key) => Object.assign({}, ...modules.map((m) => m.meta[key] || {}));

/** Static study content for the Systems view and the Failures mode (Part 4). */
export const extMeta = {
  schematics: fromMeta('schematics'),
  parts: fromMeta('parts'),
  categories: fromMeta('categories'),
  scenario: fromMeta('scenario'),
  normal: mergeMeta('normal'),
  labels: mergeMeta('labels'),
  failures: fromMeta('failures'),
};

/** Live extensions for one controller, linked to that controller's cockpit extension. */
export function createExtensions(cockpit) {
  const ctx = { readings: cockpit.readings };
  return modules.map((m) => m.create(ctx));
}

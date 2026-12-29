'use strict';
// Which make a car is, from the names iRacing gives for every driver. Every key has an icon in src/overlay/brands.js.

const MAKES = [
  // Names that also contain an engine or series brand go first.
  [/\bwilliams\b/, 'williams'], [/\bsuper formula lights\b/, 'dallara'],
  [/\bmercedes\b|\bamg\b/, 'mercedes'],
  [/\bacura\b/, 'acura'], [/\baston martin\b/, 'astonmartin'], [/\baudi\b/, 'audi'], [/\bbmw\b/, 'bmw'],
  [/\bcadillac\b/, 'cadillac'], [/\b(chevrolet|chevy|corvette|camaro|silverado)\b/, 'chevrolet'], [/\bferrari\b/, 'ferrari'],
  [/\b(ford|mustang)\b/, 'ford'], [/\b(honda|hpd)\b/, 'honda'], [/\bhyundai\b/, 'hyundai'], [/\bktm\b/, 'ktm'],
  [/\blamborghini\b/, 'lamborghini'], [/\bmazda\b/, 'mazda'], [/\bmclaren\b/, 'mclaren'], [/\bnissan\b/, 'nissan'],
  [/\bporsche\b/, 'porsche'], [/\brenault\b/, 'renault'], [/\bsubaru\b/, 'subaru'], [/\btoyota\b/, 'toyota'],
  [/\b(volkswagen|vw)\b/, 'volkswagen'],
  [/\bdallara\b/, 'dallara'], [/\bligier\b/, 'ligier'], [/\bradical\b/, 'radical'], [/\blotus\b/, 'lotus'], [/\bpontiac\b/, 'pontiac'],
  [/\bbuick\b/, 'buick'], [/\bholden\b/, 'holden'], [/\briley\b/, 'riley'], [/\bruf\b/, 'ruf'],
  [/\bkia\b/, 'kia'], [/\bram\b/, 'ram'], [/\bcaterham\b/, 'caterham'],
];

// Stock cars are often named after a series; the folder still says whose body it is: 'stockcars chevymontecarlo03'.
const FOLDERS = [
  [/chevy|camaro|silverado|impala|cruze/, 'chevrolet'], [/ford|mustang/, 'ford'], [/toyota|camry|tundra|supra|corolla/, 'toyota'],
  [/pontiac|solstice/, 'pontiac'], [/buick/, 'buick'], [/holden/, 'holden'], [/\bram\d/, 'ram'], [/superformulalights/, 'dallara'],
];

// Cars built by many small shops, or known by the series alone, get the shape of their kind.
const KINDS = [
  [/cross ?car/, 'buggy'], [/off[ -]?road|pro ?trucks/, 'truck'],
  [/usac|midget|silver ?crown|non[ -]*winged|^sprint car\b/, 'midget'], [/sprint/, 'sprint'],
  [/(dirt|outlaws).*late ?model/, 'latemodel'], [/modified/, 'modified'],
  [/late ?model|street ?stock|mini ?stock|stock ?car|nascar|\bsrx\b|gen ?4\b/, 'stock'],
  [/formula|\bf4\b|\busf ?2000|indy ?pro|\bff ?1600|\brt2000/, 'formula'],
];

const pick = (rules, s) => (rules.find(([re]) => re.test(s)) || [])[1];

/** 'porsche', 'mercedes', … a kind such as 'sprint' for cars without a make, or ''. */
function brandOf(name, shortName, folder) {
  const [a, b, c] = [name, shortName, folder].map((s) => String(s || '').toLowerCase());
  return pick(MAKES, a) || pick(MAKES, b) || pick(FOLDERS, c) || pick(KINDS, a) || pick(KINDS, b) || pick(KINDS, c) || '';
}

const KEYS = [...new Set([...MAKES, ...FOLDERS, ...KINDS].map(([, key]) => key))];

module.exports = { brandOf, KEYS };

// Sum to One, or Sum to Interest? — the toy model behind the playground.
// Everything is 2D so every number can be explained on paper:
//   embedding of a click or an ad = unit vector at an angle (degrees)
//   relevance score s_j = e_j · ad   (a dot product, i.e. cos of the angle between them)
// Real DIN scores with a small neural network on the ad, the click and their outer product;
// the dot product is a stand-in for clarity.

const CATS = {
  clothing:    { name: 'Clothing',            letter: 'C', angle: 0 },
  bags:        { name: 'Bags & accessories',  letter: 'B', angle: 90 },
  electronics: { name: 'Electronics',         letter: 'E', angle: 180 },
  outdoor:     { name: 'Outdoor',             letter: 'O', angle: 270 },
};

// 24 products, 6 per category, each a small angular offset from its category centre.
// Silk scarf and leather belt lean towards clothing: they are the "mildly relevant" clicks.
const ITEMS = [
  { id: 'tee',      name: 'Striped tee',     cat: 'clothing',    angle: -12 },
  { id: 'denim',    name: 'Denim jacket',    cat: 'clothing',    angle: -7 },
  { id: 'dress',    name: 'Summer dress',    cat: 'clothing',    angle: -2 },
  { id: 'hoodie',   name: 'Hoodie',          cat: 'clothing',    angle: 3 },
  { id: 'linen',    name: 'Linen shirt',     cat: 'clothing',    angle: 8 },
  { id: 'pyjamas',  name: "Kids' pyjamas",   cat: 'clothing',    angle: 13 },
  { id: 'handbag',  name: 'Leather handbag', cat: 'bags',        angle: 92 },
  { id: 'tote',     name: 'Tote bag',        cat: 'bags',        angle: 98 },
  { id: 'crossbody',name: 'Crossbody bag',   cat: 'bags',        angle: 85 },
  { id: 'clutch',   name: 'Evening clutch',  cat: 'bags',        angle: 80 },
  { id: 'scarf',    name: 'Silk scarf',      cat: 'bags',        angle: 58 },
  { id: 'belt',     name: 'Leather belt',    cat: 'bags',        angle: 64 },
  { id: 'phone',    name: 'Smartphone',      cat: 'electronics', angle: 180 },
  { id: 'case',     name: 'Phone case',      cat: 'electronics', angle: 186 },
  { id: 'charger',  name: 'Fast charger',    cat: 'electronics', angle: 174 },
  { id: 'earbuds',  name: 'Earbuds',         cat: 'electronics', angle: 167 },
  { id: 'watch',    name: 'Smartwatch',      cat: 'electronics', angle: 193 },
  { id: 'tablet',   name: 'Tablet',          cat: 'electronics', angle: 199 },
  { id: 'tent',     name: 'Two-person tent', cat: 'outdoor',     angle: 270 },
  { id: 'poles',    name: 'Trekking poles',  cat: 'outdoor',     angle: 263 },
  { id: 'bottle',   name: 'Water bottle',    cat: 'outdoor',     angle: 278 },
  { id: 'stove',    name: 'Camping stove',   cat: 'outdoor',     angle: 284 },
  { id: 'headlamp', name: 'Headlamp',        cat: 'outdoor',     angle: 256 },
  { id: 'rain',     name: 'Rain jacket',     cat: 'outdoor',     angle: 300 },
];

const ADS = [
  { id: 'ad-tshirt',  name: 'T-shirt',      cat: 'clothing',    angle: 0,   extra: false },
  { id: 'ad-handbag', name: 'Handbag',      cat: 'bags',        angle: 90,  extra: false },
  { id: 'ad-phone',   name: 'Phone',        cat: 'electronics', angle: 180, extra: false },
  { id: 'ad-boots',   name: 'Hiking boots', cat: 'outdoor',     angle: 270, extra: false },
  { id: 'ad-head',    name: 'Headphones',   cat: 'electronics', angle: 165, extra: true },
  { id: 'ad-stroller',name: 'Stroller',     cat: 'clothing',    angle: 40,  extra: true },
];

const TAU = 4;           // softmax temperature: logits are TAU * s_j
const HISTORY_CAP = 50;  // 40 hand-made clicks plus room for the length probe

const MODES = {
  avg: {
    label: 'Average',
    sub: 'old base model',
    rule: 'Every click gets the same weight, 1/H, whatever the ad. Weights sum to 1.',
    formula: 'v<sub>U</sub> = (1/H) Σ<sub>j</sub> e<sub>j</sub>',
  },
  softmax: {
    label: 'Softmax',
    sub: 'attention',
    rule: 'Weights follow relevance to this ad, but are forced to sum to 1. Only differences between scores matter.',
    formula: 'weight<sub>j</sub> = exp(τ score<sub>j</sub>) / Σ<sub>k</sub> exp(τ score<sub>k</sub>)',
  },
  softmax1: {
    label: 'Softmax + 1',
    sub: 'Miller 2023',
    rule: 'Softmax with 1 added to the denominator, so the weights may sum to less than 1 when every score is well below 0.',
    formula: 'weight<sub>j</sub> = exp(τ score<sub>j</sub>) / (1 + Σ<sub>k</sub> exp(τ score<sub>k</sub>))',
  },
  din: {
    label: 'DIN',
    sub: 'no softmax',
    rule: 'Each weight is the raw relevance, never normalised. The sum of weights is read as interest intensity.',
    formula: 'v<sub>U</sub> = Σ<sub>j</sub> a(e<sub>j</sub>, v<sub>A</sub>) e<sub>j</sub>, &nbsp; here a = max(0, score<sub>j</sub>)',
  },
  // Only used by the length probe: DIN with a length-dependent brake.
  dinbrake: {
    label: 'DIN + brake',
    sub: '÷ log(1 + H)',
    rule: 'DIN weights divided by log(1 + H).',
    formula: 'weight<sub>j</sub> = max(0, score<sub>j</sub>) / log(1 + H)',
  },
};

const rad = d => (d * Math.PI) / 180;
const vec = angle => [Math.cos(rad(angle)), Math.sin(rad(angle))];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

// hist: array of 2D vectors; ad: 2D vector.
function pool(mode, hist, ad) {
  const H = hist.length;
  const s = hist.map(e => dot(e, ad));
  let w;
  if (H === 0) w = [];
  else if (mode === 'avg') w = s.map(() => 1 / H);
  else if (mode === 'softmax' || mode === 'softmax1') {
    const z = s.map(x => TAU * x);
    const m = Math.max(...z, mode === 'softmax1' ? 0 : -Infinity);
    const ex = z.map(x => Math.exp(x - m));
    const denom = ex.reduce((a, b) => a + b, 0) + (mode === 'softmax1' ? Math.exp(-m) : 0);
    w = ex.map(x => x / denom);
  } else if (mode === 'din') w = s.map(x => Math.max(0, x));
  else if (mode === 'dinbrake') w = s.map(x => Math.max(0, x) / Math.log(1 + H));
  else throw new Error('unknown mode ' + mode);
  const v = [0, 0];
  hist.forEach((e, j) => { v[0] += w[j] * e[0]; v[1] += w[j] * e[1]; });
  return {
    scores: s,
    weights: w,
    v,
    vlen: Math.hypot(v[0], v[1]),
    intensity: w.reduce((a, b) => a + b, 0),
    score: dot(v, ad),
  };
}

const itemById = Object.fromEntries(ITEMS.map(i => [i.id, i]));
const rep = (ids, n) => Array.from({ length: n }, (_, i) => ids[i % ids.length]);
const CLOTHES = ['tee', 'denim', 'dress', 'hoodie', 'linen', 'pyjamas'];

const PRESETS = {
  mother: {
    label: 'Young mother',
    note: '3 clothing, 2 bags, 1 outdoor (the paper\'s example)',
    ids: ['dress', 'handbag', 'pyjamas', 'linen', 'tote', 'bottle'],
  },
  ninety: {
    label: '90/10 shopper',
    note: '9 clothing clicks and 1 phone (the paper\'s example)',
    ids: ['tee', 'denim', 'dress', 'hoodie', 'linen', 'phone', 'pyjamas', 'tee', 'hoodie', 'dress'],
  },
  window: {
    label: 'Window shopper',
    note: 'one click in each category',
    ids: ['hoodie', 'tote', 'earbuds', 'tent'],
  },
  heavy: {
    label: 'Heavy user',
    note: '30 clothing clicks and 10 phone clicks',
    ids: [...rep(CLOTHES, 30), ...rep(['phone', 'case', 'charger'], 10)]
      // interleave so the chips read as one long session
      .map((id, i, a) => a[(i * 7) % a.length]),
  },
};

// The length probe: the 90/10 shopper plus N mildly relevant clicks (scarf, belt).
function probeIds(n) { return [...PRESETS.ninety.ids, ...rep(['scarf', 'belt'], n)]; }

const histVecs = ids => ids.map(id => vec(itemById[id].angle));

if (typeof module !== 'undefined') {
  module.exports = { CATS, ITEMS, ADS, TAU, HISTORY_CAP, MODES, PRESETS, pool, vec, dot, itemById, histVecs, probeIds };
}

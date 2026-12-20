'use strict';
/* =========================================================
   Pixel-Küche – Vorrat, Ablaufdaten, Rezepte, Einkaufsliste
   Alle Daten bleiben lokal im Browser (localStorage).
   ========================================================= */

const STORE_KEY = 'pixelkueche-v1';
const ZXING_URL = 'https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js';

/* ---------- Helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const round2 = (n) => Math.round(n * 100) / 100;
const fmtNum = (n) => (n == null || n === '' ? '' : String(round2(Number(n))).replace('.', ','));
const parseNum = (s) => { const n = parseFloat(String(s ?? '').replace(',', '.')); return isNaN(n) ? 0 : n; };

function isoDate(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function today() { return isoDate(new Date()); }
function addDays(days) { const d = new Date(); d.setDate(d.getDate() + days); return isoDate(d); }
function daysUntil(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d) - t) / 86400000);
}
function expState(iso) {
  const d = daysUntil(iso);
  if (d === null) return 'none';
  if (d < 0) return 'expired';
  if (d <= 3) return 'soon';
  return 'ok';
}
function expText(iso) {
  const d = daysUntil(iso);
  if (d === null) return 'ohne Datum';
  if (d < -1) return `seit ${-d} Tagen abgelaufen`;
  if (d === -1) return 'seit gestern abgelaufen';
  if (d === 0) return 'läuft heute ab';
  if (d === 1) return 'noch 1 Tag';
  if (d < 60) return `noch ${d} Tage`;
  const [y, m, dd] = iso.split('-');
  return `bis ${dd}.${m}.${y}`;
}

/* ---------- Normalisierung & Namensabgleich ---------- */
function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function stem(w) {
  if (w === 'ei') return 'eier';
  for (const suf of ['en', 'er', 'n', 'e', 's']) {
    if (w.length > suf.length + 2 && w.endsWith(suf)) return w.slice(0, -suf.length);
  }
  return w;
}
const STOP = new Set(['frisch', 'frische', 'frischer', 'gehackt', 'gehackte', 'getrocknet', 'getrocknete', 'gemahlen', 'gemahlener', 'bio', 'klein', 'kleine', 'grosse', 'gross', 'rot', 'rote', 'gelbe', 'grune', 'weisse', 'of', 'the', 'and', 'und', 'oder', 'tk']);
function words(s) { return norm(s).split(' ').filter((w) => w && !STOP.has(w)).map(stem); }
/** Passt Rezept-Zutat zu Vorrats-Artikel? Hauptwort (letztes Wort) der Zutat muss in einem Wort des Artikels stecken. */
function nameMatches(ingName, itemName) {
  const iw = words(ingName); const tw = words(itemName);
  if (!iw.length || !tw.length) return false;
  const head = iw[iw.length - 1];
  return tw.some((w) => w === head || (head.length >= 3 && w.endsWith(head)) || (w.length >= 4 && head.endsWith(w)));
}

/* ---------- Kategorien ---------- */
const CATS = {
  milch:     { label: 'Milchprodukte',          color: '#6fa8dc', loc: 'fridge', days: 7,   shape: 'carton', kw: ['milch', 'joghurt', 'jogurt', 'sahne', 'quark', 'schmand', 'buttermilch', 'kefir', 'creme fraiche', 'mascarpone', 'skyr', 'pudding', 'saure sahne'] },
  kaese:     { label: 'Käse & Butter',          color: '#f2c14e', loc: 'fridge', days: 21,  shape: 'block',  kw: ['käse', 'gouda', 'emmentaler', 'parmesan', 'mozzarella', 'feta', 'butter', 'cheddar', 'camembert', 'brie', 'frischkäse', 'halloumi', 'ricotta', 'margarine', 'bergkäse', 'pecorino'] },
  eier:      { label: 'Eier',                   color: '#e8d6b0', loc: 'fridge', days: 21,  shape: 'eggs',   kw: ['ei', 'eier'] },
  fleisch:   { label: 'Fleisch & Wurst',        color: '#d96459', loc: 'fridge', days: 3,   shape: 'tray',   kw: ['fleisch', 'hähnchen', 'huhn', 'hühnchen', 'hackfleisch', 'hack', 'rind', 'schwein', 'wurst', 'schinken', 'salami', 'speck', 'steak', 'pute', 'bacon', 'chorizo', 'lamm', 'würstchen', 'filet', 'gulasch', 'schnitzel', 'hähnchenbrust', 'chicken', 'beef'] },
  fisch:     { label: 'Fisch & Meeresfrüchte',  color: '#7fb7be', loc: 'fridge', days: 2,   shape: 'tray',   kw: ['fisch', 'lachs', 'garnelen', 'forelle', 'kabeljau', 'shrimps', 'dorsch', 'seelachs', 'scampi'] },
  gemuese:   { label: 'Gemüse',                 color: '#6aa84f', loc: 'fridge', days: 7,   shape: 'round',  kw: ['tomate', 'gurke', 'paprika', 'karotte', 'möhre', 'zucchini', 'salat', 'brokkoli', 'spinat', 'kohl', 'lauch', 'porree', 'sellerie', 'aubergine', 'pilze', 'champignon', 'kartoffel', 'zwiebel', 'knoblauch', 'ingwer', 'avocado', 'radieschen', 'rote bete', 'kürbis', 'spargel', 'fenchel', 'süßkartoffel', 'frühlingszwiebel', 'blumenkohl', 'rucola', 'schalotte', 'chilischote', 'mais'] },
  obst:      { label: 'Obst',                   color: '#e8743b', loc: 'pantry', days: 7,   shape: 'round',  kw: ['apfel', 'äpfel', 'banane', 'birne', 'orange', 'zitrone', 'limette', 'beeren', 'erdbeere', 'himbeere', 'heidelbeere', 'traube', 'kiwi', 'mango', 'ananas', 'pfirsich', 'kirsche', 'melone', 'mandarine', 'pflaume', 'nektarine', 'clementine'] },
  kraeuter:  { label: 'Frische Kräuter',        color: '#4f8a3c', loc: 'fridge', days: 5,   shape: 'herb',   kw: ['petersilie', 'basilikum', 'schnittlauch', 'koriandergrün', 'dill', 'minze', 'kräuter', 'frischer koriander'] },
  brot:      { label: 'Brot & Backwaren',       color: '#c98a4b', loc: 'pantry', days: 4,   shape: 'bread',  kw: ['brot', 'brötchen', 'toast', 'baguette', 'wrap', 'tortilla', 'croissant', 'semmel', 'ciabatta', 'laugen'] },
  getreide:  { label: 'Nudeln, Reis & Getreide', color: '#e3b04b', loc: 'pantry', days: 365, shape: 'box',   kw: ['nudel', 'spaghetti', 'penne', 'pasta', 'reis', 'couscous', 'bulgur', 'quinoa', 'haferflocken', 'müsli', 'cornflakes', 'linsen', 'fusilli', 'tagliatelle', 'lasagne', 'gnocchi', 'polenta', 'spätzle', 'risotto', 'basmati', 'rigatoni', 'farfalle'] },
  backen:    { label: 'Backzutaten',            color: '#e9dcc0', loc: 'pantry', days: 365, shape: 'sack',   kw: ['mehl', 'zucker', 'backpulver', 'hefe', 'stärke', 'speisestärke', 'vanillezucker', 'puderzucker', 'kakao', 'natron', 'grieß', 'paniermehl', 'semmelbrösel'] },
  konserven: { label: 'Konserven',              color: '#b04a3a', loc: 'pantry', days: 730, shape: 'can',    kw: ['dose', 'konserve', 'gehackte tomaten', 'stückige tomaten', 'passata', 'passierte tomaten', 'kichererbsen', 'kidneybohnen', 'tomatenmark', 'kokosmilch', 'thunfisch', 'mais dose', 'weiße bohnen', 'pizzatomaten'] },
  saucen:    { label: 'Öle, Essig & Saucen',    color: '#9c6b30', loc: 'pantry', days: 180, shape: 'bottle', kw: ['öl', 'olivenöl', 'rapsöl', 'sonnenblumenöl', 'essig', 'sojasauce', 'sojasoße', 'sauce', 'soße', 'ketchup', 'senf', 'mayonnaise', 'mayo', 'pesto', 'brühe', 'fond', 'sirup', 'tabasco', 'balsamico', 'worcester', 'sriracha'] },
  aufstrich: { label: 'Aufstriche',             color: '#d9822b', loc: 'pantry', days: 365, shape: 'jar',    kw: ['marmelade', 'honig', 'nutella', 'konfitüre', 'erdnussbutter', 'aufstrich', 'gelee', 'nougatcreme'] },
  getraenke: { label: 'Getränke',               color: '#5b9bd5', loc: 'pantry', days: 180, shape: 'bottle', kw: ['saft', 'wasser', 'limo', 'cola', 'bier', 'wein', 'tee', 'kaffee', 'sprudel', 'schorle', 'eistee', 'limonade', 'orangensaft', 'apfelsaft'] },
  snacks:    { label: 'Snacks & Süßes',         color: '#c25b8a', loc: 'pantry', days: 120, shape: 'bag',    kw: ['schokolade', 'chips', 'kekse', 'gummibärchen', 'nüsse', 'bonbon', 'riegel', 'cracker', 'popcorn', 'mandeln', 'walnüsse', 'haselnüsse', 'salzstangen', 'schoko'] },
  gewuerze:  { label: 'Gewürze',                color: '#b5532c', loc: 'spice',  days: 730, shape: 'spice',  kw: ['salz', 'pfeffer', 'paprikapulver', 'paprika edelsüß', 'paprika rosenscharf', 'oregano', 'zimt', 'curry', 'kurkuma', 'kreuzkümmel', 'kümmel', 'muskat', 'chiliflocken', 'chilipulver', 'thymian', 'rosmarin', 'lorbeer', 'gewürz', 'majoran', 'vanilleschote', 'nelken', 'cayenne', 'knoblauchpulver', 'zwiebelpulver', 'garam masala', 'kardamom', 'anis', 'koriander', 'senfsaat', 'ras el hanout', 'italienische kräuter', 'kräuter der provence', 'piment', 'bockshornklee'] },
  sonstiges: { label: 'Sonstiges',              color: '#a39a8c', loc: 'pantry', days: 30,  shape: 'box',    kw: [] },
};
const CAT_ORDER = Object.keys(CATS);
const PANTRY_PRODUCE = ['kartoffel', 'zwiebel', 'knoblauch', 'süßkartoffel', 'kürbis', 'schalotte', 'ingwer'];

function guessCategory(name) {
  const n = String(name || '').toLowerCase();
  const ws = n.split(/[^a-zäöüß]+/).filter(Boolean);
  let best = null; let bestLen = 0;
  for (const key of CAT_ORDER) {
    for (const kw of CATS[key].kw) {
      let hit;
      if (kw.length <= 3) hit = ws.some((w) => w === kw || w.endsWith(kw));
      else hit = n.includes(kw);
      if (hit && kw.length > bestLen) { best = key; bestLen = kw.length; }
    }
  }
  return best || 'sonstiges';
}
function guessLocation(name, cat) {
  const n = String(name || '').toLowerCase();
  if (cat === 'gemuese' && PANTRY_PRODUCE.some((p) => n.includes(p))) return 'pantry';
  return (CATS[cat] || CATS.sonstiges).loc;
}

/* ---------- Bereiche & Fächer ---------- */
const LOCATIONS = { fridge: 'Kühlschrank', pantry: 'Vorratskammer', spice: 'Gewürzregal' };
const SHELVES = {
  fridge: [
    { id: 'top', label: 'Oben', cats: ['milch', 'kaese', 'aufstrich'] },
    { id: 'mid', label: 'Mitte', cats: ['fleisch', 'fisch'], fallback: true },
    { id: 'drawer', label: 'Gemüsefach', cats: ['gemuese', 'obst', 'kraeuter'] },
    { id: 'door', label: 'Tür', cats: ['getraenke', 'saucen', 'eier'] },
  ],
  pantry: [
    { id: 'top', label: 'Oben', cats: ['getreide', 'backen'] },
    { id: 'mid', label: 'Mitte', cats: ['konserven', 'saucen', 'aufstrich'], fallback: true },
    { id: 'low', label: 'Unten', cats: ['getraenke', 'snacks', 'brot', 'gemuese', 'obst', 'kraeuter'] },
  ],
};
function shelfOf(item) {
  const shelves = SHELVES[item.location];
  if (!shelves) return 'rack';
  const s = shelves.find((sh) => sh.cats.includes(item.category)) || shelves.find((sh) => sh.fallback);
  return s.id;
}

/* ---------- Einheiten ---------- */
const UNITS = ['Stück', 'g', 'kg', 'ml', 'l', 'Pck', 'Dose', 'Bund', 'EL', 'TL', 'Prise'];
function toBase(qty, unit) {
  const q = Number(qty);
  if (!q) return null;
  switch (unit) {
    case 'g': return { dim: 'mass', v: q };
    case 'kg': return { dim: 'mass', v: q * 1000 };
    case 'ml': return { dim: 'vol', v: q };
    case 'l': return { dim: 'vol', v: q * 1000 };
    case 'Stück': case '': case undefined: return { dim: 'count', v: q };
    case 'EL': case 'TL': case 'Prise': return null; // nur "vorhanden?" prüfen
    default: return { dim: unit, v: q };
  }
}
function fromBase(v, unit) {
  if (unit === 'kg' || unit === 'l') return round2(v / 1000);
  return round2(v);
}
function fmtQty(qty, unit) {
  if (!qty) return unit && !['Stück'].includes(unit) ? unit : '';
  return `${fmtNum(qty)} ${unit || ''}`.trim();
}

/* ---------- Pixel-Sprites ---------- */
const SHAPES = {
  bottle: ['...oo...', '...cc...', '...oo...', '..offo..', '.offffo.', '.ofhffo.', '.owwwwo.', '.owwwwo.', '.ofhffo.', '.offffo.', '.offfdo.', '..oooo..'],
  carton: ['...oo...', '..offo..', '.offffo.', 'oooooooo', 'ofhffffo', 'owwwwwwo', 'owwffwwo', 'owwwwwwo', 'ofhffffo', 'offffffo', 'offfffdo', 'oooooooo'],
  jar:    ['.oooooo.', '.occcco.', 'oooooooo', 'ofhffffo', 'owwwwwwo', 'owwwwwwo', 'ofhffffo', 'offfffdo', '.oooooo.'],
  spice:  ['.oooo.', '.occo.', '.oooo.', 'ohfffo', 'ohfffo', 'owwwwo', 'owwwwo', 'offfdo', 'oooooo'],
  can:    ['.oooooo.', 'occcccco', 'oooooooo', 'ofhffffo', 'owwwwwwo', 'owwwwwwo', 'ofhfffdo', 'oooooooo', 'occcccco', '.oooooo.'],
  box:    ['oooooooo', 'offffffo', 'ofhffffo', 'owwwwwwo', 'owwddwwo', 'owwwwwwo', 'offffffo', 'ofhffffo', 'offfffdo', 'oooooooo'],
  block:  ['oooooooooo', 'owwwwwwwwo', 'offhfffffo', 'offfffdffo', 'ofdffffffo', 'oooooooooo'],
  round:  ['....g...', '...gg...', '.oooooo.', 'ofhffffo', 'ofhffffo', 'offffffo', 'offfffdo', '.oooooo.'],
  bread:  ['..oooooo..', '.ofhfhffo.', 'offffffffo', 'ofdffdfffo', 'offffffffo', 'oooooooooo'],
  eggs:   ['.oo..oo..oo.', 'owwo.owwo.ow', 'owwooowwooow', 'oooooooooooo', 'offffffffffo', 'ofdffdffdffo', 'oooooooooooo'],
  tray:   ['oooooooooo', 'ohhhhhhhho', 'ohffdfffho', 'ohfffffdho', 'ohhhhhhhho', 'oooooooooo'],
  sack:   ['.o....o.', '..oooo..', '.offffo.', 'offhfffo', 'owwwwwwo', 'owwwwwwo', 'offffffo', 'ofhffffo', 'offfffdo', 'oooooooo'],
  bag:    ['o.o.o.o.', 'oooooooo', 'offffffo', 'ofhffffo', 'offwwffo', 'ofwwwwfo', 'offwwffo', 'offffffo', 'offfffdo', 'oooooooo'],
  herb:   ['g.g..g..', 'gggggg..', '.ggggg..', '..ggg...', '..ofo...', '..ofo...', '..ofo...', '..ooo...'],
  // Navigations-Icons
  i_fridge: ['oooooooo', 'owwwwwco', 'owwwwwwo', 'oooooooo', 'owwwwwco', 'owwwwwco', 'owwwwwwo', 'owwwwwwo', 'oooooooo', '.o....o.'],
  i_list:   ['oooooooo', 'owwwwwwo', 'owffffwo', 'owwwwwwo', 'owffffwo', 'owwwwwwo', 'owffwwwo', 'owwwwwwo', 'oooooooo'],
  i_book:   ['oooooooo.', 'offfofffo', 'ofwfofwfo', 'offfofffo', 'ofwfofwfo', 'offfofffo', 'oooooooo.'],
  i_cart:   ['oo.......', '.offffffo', '.ofwfwfo.', '.offffffo', '..ooooo..', '..o...o..'],
  i_gear:   ['...oo...', '.oohhoo.', '.ohffho.', 'ohfoofho', 'ofhoofdo', '.offfdo.', '.oodfoo.', '...oo...'],
};
const SHAPE_LABELS = { bottle: 'Flasche', carton: 'Tetrapak', jar: 'Glas', spice: 'Gewürzdose', can: 'Dose', box: 'Packung', block: 'Block', round: 'Obst/Gemüse', bread: 'Brot', eggs: 'Eierkarton', tray: 'Schale', sack: 'Tüte/Sack', bag: 'Snacktüte', herb: 'Bund' };

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const t = amt < 0 ? 0 : 255; const p = Math.abs(amt);
  r = Math.round((t - r) * p + r); g = Math.round((t - g) * p + g); b = Math.round((t - b) * p + b);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}
const spriteCache = new Map();
function sprite(shape, color = '#a39a8c', px = 3) {
  const key = shape + color + px;
  if (spriteCache.has(key)) return spriteCache.get(key);
  const grid = SHAPES[shape] || SHAPES.box;
  const pal = { o: '#3b2414', f: color, d: shade(color, -0.28), h: shade(color, 0.45), w: '#fff6e0', c: '#8a7d6b', g: '#4f8a3c' };
  const w = Math.max(...grid.map((r) => r.length)); const h = grid.length;
  let rects = '';
  grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      if (ch === '.' || !pal[ch]) { x++; continue; }
      let len = 1; while (row[x + len] === ch) len++;
      rects += `<rect x="${x}" y="${y}" width="${len}" height="1" fill="${pal[ch]}"/>`;
      x += len;
    }
  });
  const svg = `<svg class="sprite" viewBox="0 0 ${w} ${h}" width="${w * px}" height="${h * px}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
  spriteCache.set(key, svg);
  return svg;
}
const PRODUCE_COLORS = [
  ['tomate', '#d9473b'], ['paprika', '#d9473b'], ['apfel', '#cf3f35'], ['äpfel', '#cf3f35'], ['kirsch', '#a3243b'], ['erdbeer', '#e0453f'], ['himbeer', '#d14a6a'],
  ['karotte', '#e8862e'], ['möhre', '#e8862e'], ['orange', '#f0962e'], ['mandarine', '#f0962e'], ['kürbis', '#e0802a'], ['pfirsich', '#f2a35e'],
  ['zitrone', '#f2d23e'], ['banane', '#f2d23e'], ['mais', '#f2c83e'], ['ananas', '#e8c04a'],
  ['zwiebel', '#c98a4b'], ['kartoffel', '#b88a55'], ['ingwer', '#d4a65e'], ['pilz', '#c9b08a'], ['champignon', '#d8c7a8'],
  ['knoblauch', '#efe6d2'], ['blumenkohl', '#efe6d2'], ['aubergine', '#6b3f7a'], ['pflaume', '#6b3f7a'], ['traube', '#7a4a8a'], ['heidelbeer', '#4a5a9a'],
];
function itemColor(item) {
  const cat = CATS[item.category] || CATS.sonstiges;
  if (['gemuese', 'obst'].includes(item.category) && item.name) {
    const n = item.name.toLowerCase();
    const hit = PRODUCE_COLORS.find(([k]) => n.includes(k));
    if (hit) return hit[1];
  }
  return cat.color;
}
function itemSprite(item, px = 3) {
  const cat = CATS[item.category] || CATS.sonstiges;
  return sprite(item.shape || cat.shape, itemColor(item), px);
}

/* ---------- State ---------- */
let state = load();
function defaultState() {
  return { items: [], recipes: [], shopping: [], products: {}, staples: ['Wasser', 'Salz', 'Pfeffer', 'Öl'], listFilter: 'all' };
}
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return { ...defaultState(), ...JSON.parse(raw) };
  } catch (e) { console.warn('Laden fehlgeschlagen', e); }
  return defaultState();
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (e) { toast('Speichern fehlgeschlagen – Speicher voll?'); }
}
function commit() { save(); render(); }

/* ---------- UI: Toast, Sheet ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}
function openSheet(title, html) {
  $('#sheet-title').textContent = title;
  const body = $('#sheet-body'); body.innerHTML = html; body.scrollTop = 0;
  $('#sheet-backdrop').hidden = false;
  return body;
}
function closeSheet() { $('#sheet-backdrop').hidden = true; $('#sheet-body').innerHTML = ''; }
function confirmSheet(title, html, okLabel, onOk, okClass = 'btn-green') {
  const body = openSheet(title, `${html}<div class="actions"><button class="btn btn-ghost" data-x="no">Abbrechen</button><button class="btn ${okClass}" data-x="yes">${esc(okLabel)}</button></div>`);
  $('[data-x=no]', body).onclick = closeSheet;
  $('[data-x=yes]', body).onclick = () => { closeSheet(); onOk(); };
}

/* ---------- Navigation ---------- */
let currentView = 'kitchen';
function showView(v) {
  currentView = v;
  $$('.view').forEach((s) => { s.hidden = s.id !== 'view-' + v; });
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  render();
  window.scrollTo(0, 0);
}

/* ---------- Render ---------- */
function render() {
  const n = state.shopping.filter((s) => !s.done).length;
  const badge = $('#shop-badge'); badge.hidden = !n; badge.textContent = n;
  updateExpButton();
  if (currentView === 'kitchen') renderKitchen();
  else if (currentView === 'list') renderList();
  else if (currentView === 'recipes') renderRecipes();
  else if (currentView === 'shopping') renderShopping();
}

function sortByExpiry(a, b) {
  const da = daysUntil(a.expiry); const db = daysUntil(b.expiry);
  return (da ?? 99999) - (db ?? 99999) || a.name.localeCompare(b.name);
}

const APP_W = 440; // App läuft immer im Handyformat (siehe --app-w in styles.css)
const appWidth = () => Math.min(window.innerWidth, APP_W);
const compactMode = () => false; // große Objekte, gut lesbar
function objHtml(item) {
  const st = expState(item.expiry);
  const flag = st === 'expired' ? '<span class="flag expired">!</span>' : st === 'soon' ? `<span class="flag">${Math.max(0, daysUntil(item.expiry))}</span>` : '';
  return `<button class="obj" data-act="edit-item" data-id="${item.id}" title="${esc(item.name)} – ${esc(fmtQty(item.qty, item.unit))} – ${esc(expText(item.expiry))}">
    ${flag}${itemSprite(item, compactMode() ? 2 : 3)}<span class="obj-name">${esc(item.name)}</span></button>`;
}
function shelfHtml(items, emptyText = 'leer') {
  return `<div class="shelf-items">${items.length ? items.map(objHtml).join('') : `<span class="shelf-empty">${emptyText}</span>`}</div>`;
}

/* ---------- Bald-ablaufend-Dropdown (Kopfleiste) ---------- */
function dueItems() { return state.items.filter((i) => ['expired', 'soon'].includes(expState(i.expiry))).sort(sortByExpiry); }
function updateExpButton() {
  const due = dueItems(); const b = $('#btn-exp');
  b.hidden = !due.length;
  $('#exp-count').textContent = due.length;
  b.classList.toggle('has-expired', due.some((i) => expState(i.expiry) === 'expired'));
  if (!due.length) setExpDropdown(false);
  else if (!$('#exp-dropdown').hidden) renderExpDropdown();
}
function renderExpDropdown() {
  const due = dueItems();
  $('#exp-dropdown').innerHTML = `<h3>Bald ablaufend (${due.length})</h3>
    ${due.map((i) => `<button class="exp-row" data-act="edit-item" data-id="${i.id}"><span class="sp">${itemSprite(i, 2)}</span><span class="grow">${esc(i.name)}</span><span class="badge-exp ${expState(i.expiry)}">${esc(expText(i.expiry))}</span></button>`).join('')}
    <button class="btn btn-small btn-block" data-act="goto-recipes">Rezepte dafür finden →</button>`;
}
function setExpDropdown(open) {
  const dd = $('#exp-dropdown'); const b = $('#btn-exp');
  if (open) renderExpDropdown();
  dd.hidden = !open; b.classList.toggle('open', open); b.setAttribute('aria-expanded', String(open));
}

/* ---------- Küche (Vollbild) ---------- */
let spiceOpen = false;
let doorOpen = false;
function renderKitchen() {
  const el = $('#view-kitchen');
  const compact = compactMode();
  const by = (loc) => state.items.filter((i) => i.location === loc).sort(sortByExpiry);
  const fridge = by('fridge'); const pantry = by('pantry'); const spice = by('spice');
  const onShelf = (arr, id) => arr.filter((i) => shelfOf(i) === id);
  const door = onShelf(fridge, 'door');

  // Gewürzregal: so viele Dosen pro Brett, wie in die Breite passen
  const perRow = Math.max(4, Math.floor((appWidth() - 30) / (compact ? 46 : 58)));
  const rows = [];
  for (let i = 0; i < Math.max(1, Math.ceil(spice.length / perRow)); i++) rows.push(spice.slice(i * perRow, i * perRow + perRow));

  el.innerHTML = `
    <div class="stage ${compact ? 'compact' : ''}">
      ${spiceOpen ? '<div class="spice-backdrop" data-act="close-spice"></div>' : ''}
      <div class="spice-drawer ${spiceOpen ? 'open' : ''}" id="spice-drawer">
        <div class="spice-panel">
          ${rows.map((r) => `<div class="spice-row">${shelfHtml(r, spice.length ? '' : 'Noch keine Gewürze')}</div><div class="spice-rail"></div>`).join('')}
        </div>
        <button class="spice-handle" id="spice-handle" aria-label="Gewürzregal auf- oder zuklappen">Gewürzregal <span class="count">${spice.length}</span> <span class="caret"></span></button>
      </div>
      ${state.items.length === 0 ? `<div class="empty-hint">
          <p><b>Deine Küche ist noch leer.</b></p>
          <p class="small">Tippe auf <b>+</b>, um Lebensmittel per Barcode oder von Hand hinzuzufügen.</p>
          <button class="btn btn-ghost btn-small" data-act="demo">Beispiel-Küche laden</button>
        </div>` : ''}
      <div class="rooms">
        <div class="room">
          <div class="room-label">Kühlschrank <span class="count">${fridge.length}</span></div>
          <div class="fridge-wrap">
            <div class="fridge"><div class="fridge-inside">
              <div class="fridge-lamp"></div>
              <div class="shelf"><span class="shelf-label">Oben</span>${shelfHtml(onShelf(fridge, 'top'))}</div>
              <div class="shelf"><span class="shelf-label">Mitte</span>${shelfHtml(onShelf(fridge, 'mid'))}</div>
              <div class="fridge-drawer"><span class="shelf-label">Gemüse</span>${shelfHtml(onShelf(fridge, 'drawer'))}</div>
            </div></div>
            ${doorOpen ? '<div class="drawer-backdrop" data-act="close-door"></div>' : ''}
            <div class="door-drawer ${doorOpen ? 'open' : ''}" id="door-drawer">
              <button class="door-handle" id="door-handle" aria-label="Kühlschranktür auf- oder zuklappen"><span class="caret"></span><span class="vlabel">Tür</span><span class="count">${door.length}</span></button>
              <div class="door-panel">
                <div class="door-rack">${shelfHtml(door.filter((_, i) => i % 3 === 0), door.length ? '' : 'Tür ist leer')}</div>
                <div class="door-rack">${shelfHtml(door.filter((_, i) => i % 3 === 1), '')}</div>
                <div class="door-rack">${shelfHtml(door.filter((_, i) => i % 3 === 2), '')}</div>
              </div>
            </div>
          </div>
        </div>
        <div class="room">
          <div class="room-label">Vorrat <span class="count">${pantry.length}</span></div>
          <div class="pantry"><div class="pantry-inner">
            ${SHELVES.pantry.map((s) => `<div class="shelf"><span class="shelf-label">${s.label}</span>${shelfHtml(onShelf(pantry, s.id))}</div>`).join('')}
          </div></div>
        </div>
      </div>
    </div>`;
  // Volle Fächer: unten anfangen (dort stehen die Sachen auf dem Brett)
  $$('.rooms .shelf, .rooms .fridge-drawer, .rooms .door-rack', el).forEach((s) => { s.scrollTop = s.scrollHeight; });
  bindDrawer($('#spice-drawer'), $('#spice-handle'), 'y', () => spiceOpen, setSpice);
  bindDrawer($('#door-drawer'), $('#door-handle'), 'x', () => doorOpen, setDoor);
}

/** Schublade öffnen/schließen inkl. Abdunklung zum Wegtippen */
function toggleDrawer(drawerSel, backdropClass, act, open) {
  const d = $(drawerSel); if (!d) return;
  d.classList.toggle('open', open);
  const host = d.parentElement; const bd = $(':scope > .' + backdropClass, host);
  if (open && !bd) d.insertAdjacentHTML('beforebegin', `<div class="${backdropClass}" data-act="${act}"></div>`);
  else if (!open && bd) bd.remove();
}
function setSpice(open) { spiceOpen = open; toggleDrawer('#spice-drawer', 'spice-backdrop', 'close-spice', open); }
function setDoor(open) { doorOpen = open; toggleDrawer('#door-drawer', 'drawer-backdrop', 'close-door', open); }

/**
 * Griff einer Schublade: antippen = auf/zu, ziehen = Schublade folgt dem Finger.
 * axis 'y': kommt von oben (zu = nach oben verschoben), axis 'x': kommt von rechts (zu = nach rechts verschoben).
 */
function bindDrawer(d, h, axis, isOpen, setOpen) {
  if (!d || !h) return;
  const sign = axis === 'y' ? -1 : 1; // Richtung, in die die geschlossene Schublade verschoben ist
  let start = null; let moved = false; let size = 0; let off = 0;
  const pos = (e) => (axis === 'y' ? e.clientY : e.clientX);
  h.addEventListener('pointerdown', (e) => {
    start = pos(e); moved = false; size = axis === 'y' ? d.offsetHeight : d.offsetWidth;
    off = isOpen() ? 0 : sign * size;
    d.style.transition = 'none'; h.setPointerCapture(e.pointerId);
  });
  h.addEventListener('pointermove', (e) => {
    if (start === null) return;
    const delta = pos(e) - start;
    if (Math.abs(delta) > 6) moved = true;
    if (!moved) return;
    const base = isOpen() ? 0 : sign * size;
    off = Math.max(Math.min(0, sign * size), Math.min(Math.max(0, sign * size), base + delta));
    d.style.transform = axis === 'y' ? `translateY(${off}px)` : `translateX(${off}px)`;
  });
  const end = () => {
    if (start === null) return;
    start = null; d.style.transition = ''; d.style.transform = '';
    if (!moved) setOpen(!isOpen());
    else setOpen(Math.abs(off) < size * 0.6);
  };
  h.addEventListener('pointerup', end);
  h.addEventListener('pointercancel', end);
}

function renderList() {
  const el = $('#view-list');
  const q = el.dataset.q || '';
  const f = state.listFilter || 'all';
  let items = state.items.filter((i) => f === 'all' || i.location === f);
  if (q) items = items.filter((i) => norm(i.name).includes(norm(q)) || norm(CATS[i.category]?.label).includes(norm(q)));
  const groups = CAT_ORDER.map((c) => [c, items.filter((i) => i.category === c).sort(sortByExpiry)]).filter(([, a]) => a.length);
  el.innerHTML = `
    <input class="searchbar" id="list-search" placeholder="🔍 Suchen …" value="${esc(q)}">
    <div class="chips">
      ${[['all', 'Alle'], ['fridge', 'Kühlschrank'], ['pantry', 'Vorrat'], ['spice', 'Gewürze']].map(([k, l]) => `<button class="chip ${f === k ? 'active' : ''}" data-act="filter" data-f="${k}">${l}</button>`).join('')}
    </div>
    ${groups.length ? groups.map(([c, arr]) => `
      <div class="group-title"><span class="swatch" style="background:${CATS[c].color}"></span>${esc(CATS[c].label)} <span class="muted small">(${arr.length})</span></div>
      ${arr.map((i) => `<button class="list-row" data-act="edit-item" data-id="${i.id}">
          <span class="sprite-box">${itemSprite(i, 3)}</span>
          <span class="info"><span class="name">${esc(i.name)}</span><br><span class="meta">${esc(fmtQty(i.qty, i.unit))} · ${LOCATIONS[i.location]}</span></span>
          <span class="badge-exp ${expState(i.expiry)}">${esc(expText(i.expiry))}</span>
        </button>`).join('')}
    `).join('') : `<div class="panel empty">${state.items.length ? 'Nichts gefunden.' : 'Noch keine Lebensmittel. Tippe auf +.'}</div>`}`;
  const s = $('#list-search', el);
  s.oninput = () => { el.dataset.q = s.value; const pos = s.selectionStart; renderList(); const n = $('#list-search', el); n.focus(); n.setSelectionRange(pos, pos); };
}

/* ---------- Rezept-Abgleich ---------- */
function isStaple(name) {
  const iw = words(name); if (!iw.length) return false;
  const head = iw[iw.length - 1];
  return state.staples.some((s) => { const sw = words(s); const st = sw[sw.length - 1]; return st && (head === st || head.endsWith(st)); });
}
function analyzeRecipe(r) {
  const rows = r.ingredients.map((ing) => {
    if (isStaple(ing.name)) return { ing, status: 'staple', matches: [] };
    const matches = state.items.filter((it) => nameMatches(ing.name, it.name)).sort(sortByExpiry);
    if (!matches.length) return { ing, status: 'missing', matches };
    const need = toBase(ing.qty, ing.unit);
    if (!need) return { ing, status: 'ok', matches };
    let have = 0; let comparable = false;
    for (const m of matches) { const b = toBase(m.qty, m.unit); if (b && b.dim === need.dim) { have += b.v; comparable = true; } }
    if (!comparable || have >= need.v - 1e-6) return { ing, status: 'ok', matches };
    return { ing, status: 'partial', matches, missingBase: need.v - have, dim: need.dim };
  });
  const missing = rows.filter((x) => x.status === 'missing' || x.status === 'partial');
  const expiring = [...new Set(rows.flatMap((x) => (x.status === 'ok' || x.status === 'partial') ? x.matches.filter((m) => ['soon', 'expired'].includes(expState(m.expiry))).map((m) => m.name) : []))];
  return { rows, missing, expiring, canCook: missing.length === 0 };
}
function isSeriousEats(url) { return /seriouseats\.com/i.test(url || ''); }

function recipeCard(r, a) {
  const have = a.rows.filter((x) => x.status === 'ok' || x.status === 'partial').flatMap((x) => x.matches.slice(0, 1));
  return `<button class="recipe-card" data-act="open-recipe" data-id="${r.id}">
    <h4>${esc(r.title)}</h4>
    <div>
      ${isSeriousEats(r.url) ? '<span class="tag tag-se">Serious Eats</span>' : r.url ? '<span class="tag tag-own">Link</span>' : '<span class="tag tag-own">Eigenes Rezept</span>'}
      ${a.canCook ? '<span class="tag tag-ok">✓ alles da</span>' : `<span class="tag tag-miss">fehlt: ${a.missing.length}</span>`}
      ${a.expiring.length ? `<span class="tag tag-use">⏰ verbraucht ${esc(a.expiring.slice(0, 3).join(', '))}</span>` : ''}
    </div>
    ${have.length ? `<div class="sprites">${have.slice(0, 12).map((m) => itemSprite(m, 2)).join('')}</div>` : ''}
    ${a.canCook ? '' : `<div class="small muted">Fehlt: ${esc(a.missing.map((x) => x.ing.name).join(', '))}</div>`}
  </button>`;
}

function renderRecipes() {
  const el = $('#view-recipes');
  const q = el.dataset.q || '';
  let list = state.recipes.map((r) => ({ r, a: analyzeRecipe(r) }));
  if (q) list = list.filter(({ r }) => norm(r.title).includes(norm(q)) || r.ingredients.some((i) => norm(i.name).includes(norm(q))));
  const sorter = (x, y) => y.a.expiring.length - x.a.expiring.length || x.a.missing.length - y.a.missing.length || x.r.title.localeCompare(y.r.title);
  const can = list.filter((x) => x.a.canCook).sort(sorter);
  const need = list.filter((x) => !x.a.canCook).sort(sorter);
  el.innerHTML = `
    <input class="searchbar" id="recipe-search" placeholder="🔍 Rezept oder Zutat suchen …" value="${esc(q)}">
    ${state.recipes.length === 0 ? `<div class="panel empty"><p><b>Noch keine Rezepte.</b></p><p>Tippe auf <b>+</b>, um ein eigenes Rezept oder einen Serious-Eats-Link zu speichern.</p></div>` : ''}
    ${can.length ? `<div class="plaque">Kannst du jetzt kochen <span class="count">${can.length}</span></div>${can.map((x) => recipeCard(x.r, x.a)).join('')}` : ''}
    ${need.length ? `<div class="plaque">Da fehlt noch etwas <span class="count">${need.length}</span></div>${need.map((x) => recipeCard(x.r, x.a)).join('')}` : ''}
  `;
  const s = $('#recipe-search', el);
  s.oninput = () => { el.dataset.q = s.value; const pos = s.selectionStart; renderRecipes(); const n = $('#recipe-search', el); n.focus(); n.setSelectionRange(pos, pos); };
}

function openRecipe(id) {
  const r = state.recipes.find((x) => x.id === id); if (!r) return;
  const a = analyzeRecipe(r);
  const icon = { ok: ['✓', 'ok'], staple: ['✓', 'ok'], partial: ['½', 'part'], missing: ['✗', 'miss'] };
  const body = openSheet(r.title, `
    <div style="margin-bottom:10px">
      ${isSeriousEats(r.url) ? '<span class="tag tag-se">Serious Eats</span>' : '<span class="tag tag-own">Eigenes Rezept</span>'}
      ${r.servings ? `<span class="tag">${esc(r.servings)} Portionen</span>` : ''}
      ${a.expiring.length ? `<span class="tag tag-use">⏰ verbraucht ${esc(a.expiring.join(', '))}</span>` : ''}
    </div>
    ${r.url ? `<p><a class="btn btn-ghost btn-block" href="${esc(r.url)}" target="_blank" rel="noopener">Original-Rezept öffnen ↗</a></p>` : ''}
    <h3>Zutaten</h3>
    <ul class="ing-list">
      ${a.rows.map((x) => {
        const [sym, cls] = icon[x.status];
        let note = '';
        if (x.status === 'staple') note = 'Grundzutat';
        else if (x.matches.length) note = 'da: ' + x.matches.map((m) => `${m.name}${m.qty ? ' (' + fmtQty(m.qty, m.unit) + ')' : ''}`).join(', ');
        if (x.status === 'partial') note += ' – reicht nicht';
        return `<li><span class="st ${cls}">${sym}</span><span class="grow"><b>${esc(fmtQty(x.ing.qty, x.ing.unit))}</b> ${esc(x.ing.name)}<br><span class="small muted">${esc(note)}</span></span></li>`;
      }).join('')}
    </ul>
    ${r.steps ? `<h3>Zubereitung</h3><div class="steps">${esc(r.steps)}</div>` : ''}
    <div class="actions">
      ${a.missing.length ? `<button class="btn" data-x="shop">🛒 Fehlendes auf Einkaufsliste (${a.missing.length})</button>` : ''}
      <button class="btn btn-green" data-x="cook">🍳 Hab ich gekocht</button>
    </div>
    <div class="actions">
      <button class="btn btn-ghost" data-x="edit">Bearbeiten</button>
      <button class="btn btn-red" data-x="del">Löschen</button>
    </div>`);
  const shopBtn = $('[data-x=shop]', body);
  if (shopBtn) shopBtn.onclick = () => { addMissingToShopping(a); closeSheet(); };
  $('[data-x=cook]', body).onclick = () => cookRecipe(r);
  $('[data-x=edit]', body).onclick = () => openRecipeForm(r);
  $('[data-x=del]', body).onclick = () => confirmSheet('Rezept löschen?', `<p>„${esc(r.title)}“ wirklich löschen?</p>`, 'Löschen', () => {
    state.recipes = state.recipes.filter((x) => x.id !== r.id); commit(); toast('Rezept gelöscht');
  }, 'btn-red');
}

function addToShopping(name, qty, unit) {
  const ex = state.shopping.find((s) => !s.done && norm(s.name) === norm(name));
  if (ex) {
    const a = toBase(ex.qty, ex.unit); const b = toBase(qty, unit);
    if (a && b && a.dim === b.dim) ex.qty = fromBase(a.v + b.v, ex.unit);
    else if (!ex.qty && qty) { ex.qty = qty; ex.unit = unit; }
    return false;
  }
  state.shopping.push({ id: uid(), name, qty: qty || '', unit: unit || '', done: false });
  return true;
}
function addMissingToShopping(a) {
  let n = 0;
  for (const x of a.missing) {
    let qty = x.ing.qty; const unit = x.ing.unit;
    if (x.status === 'partial') qty = fromBase(x.missingBase, unit);
    addToShopping(x.ing.name, qty, unit); n++;
  }
  commit(); toast(`${n} Zutat${n === 1 ? '' : 'en'} auf der Einkaufsliste`);
}

function cookRecipe(r) {
  // Plan berechnen, was abgezogen wird
  const plan = []; // {item, newQty, removed, text}
  const sim = new Map(state.items.map((i) => [i.id, Number(i.qty) || 0]));
  for (const ing of r.ingredients) {
    if (isStaple(ing.name)) continue;
    const need = toBase(ing.qty, ing.unit);
    const matches = state.items.filter((it) => nameMatches(ing.name, it.name)).sort(sortByExpiry);
    if (!matches.length) continue;
    if (!need) continue; // EL/TL/Prise: nichts abziehen
    let rest = need.v;
    for (const m of matches) {
      if (rest <= 1e-6) break;
      const b = toBase(sim.get(m.id), m.unit);
      if (!b || b.dim !== need.dim) continue;
      const take = Math.min(b.v, rest); rest -= take;
      const nq = fromBase(b.v - take, m.unit); sim.set(m.id, nq);
      plan.push({ id: m.id, name: m.name, take: fromBase(take, m.unit), unit: m.unit, newQty: nq });
    }
  }
  const html = plan.length
    ? `<p>Diese Mengen werden vom Vorrat abgezogen:</p><ul class="ing-list">${plan.map((p) => `<li><span class="st">−</span><span class="grow"><b>${esc(fmtQty(p.take, p.unit))}</b> ${esc(p.name)} <span class="small muted">${p.newQty <= 0 ? '(aufgebraucht)' : '→ noch ' + esc(fmtQty(p.newQty, p.unit))}</span></span></li>`).join('')}</ul><p class="small muted">Zutaten ohne vergleichbare Menge (z. B. EL, TL) bleiben unverändert.</p>`
    : '<p>Keine Mengen zum Abziehen gefunden (Zutaten fehlen oder haben keine vergleichbare Einheit).</p>';
  confirmSheet('Guten Appetit! 🍳', html, plan.length ? 'Abziehen' : 'OK', () => {
    for (const p of plan) {
      const it = state.items.find((i) => i.id === p.id); if (!it) continue;
      it.qty = p.newQty;
    }
    state.items = state.items.filter((i) => !(plan.some((p) => p.id === i.id) && Number(i.qty) <= 0));
    commit(); if (plan.length) toast('Vorrat aktualisiert');
  });
}

/* ---------- Einkaufsliste ---------- */
function renderShopping() {
  const el = $('#view-shopping');
  const open = state.shopping.filter((s) => !s.done);
  const done = state.shopping.filter((s) => s.done);
  const row = (s) => `<div class="shop-row ${s.done ? 'done' : ''}">
      <button class="checkbox" data-act="toggle-shop" data-id="${s.id}" aria-label="abhaken">${s.done ? '✓' : ''}</button>
      <span class="name">${esc(s.name)}</span>
      <span class="muted small">${esc(fmtQty(s.qty, s.unit))}</span>
      <button class="del" data-act="del-shop" data-id="${s.id}" aria-label="entfernen">X</button>
    </div>`;
  el.innerHTML = `
    <form class="row" id="shop-add" style="margin-bottom:12px">
      <input id="shop-input" class="grow" placeholder="z. B. 500 g Mehl" autocomplete="off">
      <button class="btn" type="submit">+</button>
    </form>
    ${state.shopping.length === 0 ? '<div class="panel empty">Die Einkaufsliste ist leer.<br><span class="small">Fehlende Zutaten kannst du direkt aus einem Rezept hinzufügen.</span></div>' : ''}
    ${open.map(row).join('')}
    ${done.length ? `<div class="plaque" style="margin-top:12px">Im Korb <span class="count">${done.length}</span></div>${done.map(row).join('')}
      <div class="actions">
        <button class="btn btn-green" data-act="shop-to-stock">📦 In den Vorrat einräumen</button>
        <button class="btn btn-ghost" data-act="shop-clear">Erledigte löschen</button>
      </div>` : ''}`;
  $('#shop-add', el).onsubmit = (e) => {
    e.preventDefault();
    const v = $('#shop-input', el).value.trim(); if (!v) return;
    const p = parseIngredientLine(v);
    addToShopping(p.name, p.qty, p.unit); commit();
    $('#shop-input', $('#view-shopping')).focus();
  };
}

function shoppingToStock() {
  const done = state.shopping.filter((s) => s.done);
  for (const s of done) {
    const cat = guessCategory(s.name);
    let qty = Number(s.qty) || 1; let unit = s.unit || 'Stück';
    if (['EL', 'TL', 'Prise'].includes(unit)) { qty = 1; unit = 'Pck'; }
    state.items.push({ id: uid(), name: s.name, category: cat, location: guessLocation(s.name, cat), qty, unit, expiry: addDays(CATS[cat].days), barcode: '', shape: '', added: today() });
  }
  state.shopping = state.shopping.filter((s) => !s.done);
  commit();
  toast(`${done.length} Sache${done.length === 1 ? '' : 'n'} eingeräumt – Ablaufdaten geschätzt`);
}

/* ---------- Zutaten-Parser ---------- */
const UNIT_ALIASES = {
  g: ['g', 'gr', 'gramm'], kg: ['kg', 'kilo'], ml: ['ml'], l: ['l', 'liter', 'ltr'],
  EL: ['el', 'esslöffel', 'essl', 'tbsp', 'tablespoon', 'tablespoons', 'tbs'],
  TL: ['tl', 'teelöffel', 'teel', 'tsp', 'teaspoon', 'teaspoons'],
  Prise: ['prise', 'prisen', 'pinch'], Bund: ['bund', 'bunch'], Dose: ['dose', 'dosen', 'can', 'cans'],
  Pck: ['pck', 'packung', 'packungen', 'päckchen', 'pkg', 'package', 'pack'],
  Stück: ['stück', 'stk', 'st', 'zehe', 'zehen', 'clove', 'cloves', 'scheibe', 'scheiben', 'zweig', 'zweige', 'sprig', 'sprigs', 'large', 'medium', 'small'],
  _cup: ['cup', 'cups', 'tasse', 'tassen'], _cl: ['cl'], _oz: ['oz', 'ounce', 'ounces'], _lb: ['lb', 'lbs', 'pound', 'pounds'],
};
const FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
function parseIngredientLine(line) {
  let s = String(line).trim().replace(/^[-•*·]\s*/, '');
  let qty = 0;
  // "1 1/2", "1/2", "2,5", "1½", "½"
  const m = s.match(/^(?:(\d+)\s+(\d+)\/(\d+)|(\d+)\/(\d+)|(\d+(?:[.,]\d+)?)\s*([½¼¾⅓⅔⅛])?|([½¼¾⅓⅔⅛]))/);
  if (m) {
    if (m[1]) qty = Number(m[1]) + Number(m[2]) / Number(m[3]);
    else if (m[4]) qty = Number(m[4]) / Number(m[5]);
    else if (m[6]) qty = parseNum(m[6]) + (m[7] ? FRAC[m[7]] : 0);
    else if (m[8]) qty = FRAC[m[8]];
    s = s.slice(m[0].length).trim();
    s = s.replace(/^(?:[-–]|bis|to)\s*\d+(?:[.,]\d+)?\s*/i, '').trim(); // Bereiche "1-2"
  }
  let unit = '';
  const um = s.match(/^([a-zA-ZäöüÄÖÜß]+)\.?\s+(.*)$/);
  if (um) {
    const tok = um[1].toLowerCase();
    for (const [u, al] of Object.entries(UNIT_ALIASES)) {
      if (al.includes(tok)) {
        unit = u; s = um[2];
        if (u === '_cup') { unit = 'ml'; qty = round2((qty || 1) * 240); }
        if (u === '_cl') { unit = 'ml'; qty = round2(qty * 10); }
        if (u === '_oz') { unit = 'g'; qty = round2(qty * 28.35); }
        if (u === '_lb') { unit = 'g'; qty = round2(qty * 453.6); }
        break;
      }
    }
  }
  s = s.replace(/^(of|von)\s+/i, '').split(',')[0].replace(/\(.*?\)/g, '').trim();
  if (qty && !unit) unit = 'Stück';
  return { name: s || String(line).trim(), qty: qty ? round2(qty) : '', unit };
}

/* ---------- Artikel-Formular ---------- */
function unitOptions(sel) { return UNITS.map((u) => `<option ${u === sel ? 'selected' : ''}>${u}</option>`).join(''); }

function openItemForm(existing = null, prefill = {}) {
  const it = existing ? { ...existing } : { name: '', category: 'sonstiges', location: 'pantry', qty: 1, unit: 'Stück', expiry: addDays(30), barcode: '', shape: '', ...prefill };
  const dirty = { category: !!existing, location: !!existing, expiry: !!existing, shape: !!existing };
  const body = openSheet(existing ? 'Bearbeiten' : 'Lebensmittel hinzufügen', `
    ${existing ? '' : '<button class="btn btn-block" type="button" data-x="scan">📷 Barcode scannen</button><p class="small muted" style="text-align:center;margin:6px 0 12px">oder von Hand eintragen:</p>'}
    <form id="item-form" autocomplete="off">
      <div class="preview-box"><div class="sprite-wrap" id="prev-sprite"></div><div class="grow"><b id="prev-name">–</b><div class="small muted" id="prev-meta"></div></div></div>
      <div class="form-grid">
        <label class="field full"><span>Name</span><input name="name" required value="${esc(it.name)}" placeholder="z. B. Vollmilch" list="name-suggest"></label>
        <label class="field"><span>Menge</span><input name="qty" inputmode="decimal" value="${esc(fmtNum(it.qty))}"></label>
        <label class="field"><span>Einheit</span><select name="unit">${unitOptions(it.unit)}</select></label>
        <label class="field full"><span>Kategorie</span><select name="category">${CAT_ORDER.map((c) => `<option value="${c}" ${c === it.category ? 'selected' : ''}>${esc(CATS[c].label)}</option>`).join('')}</select></label>
        <label class="field"><span>Ort</span><select name="location">${Object.entries(LOCATIONS).map(([k, l]) => `<option value="${k}" ${k === it.location ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Form</span><select name="shape"><option value="">Automatisch</option>${Object.entries(SHAPE_LABELS).map(([k, l]) => `<option value="${k}" ${k === it.shape ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field full"><span>Ablaufdatum</span><input type="date" name="expiry" value="${esc(it.expiry || '')}"><div class="hint" id="exp-hint"></div></label>
      </div>
      <input type="hidden" name="barcode" value="${esc(it.barcode || '')}">
      <datalist id="name-suggest">${[...new Set([...Object.values(state.products).map((p) => p.name), ...state.items.map((i) => i.name)])].slice(0, 200).map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="actions"><button class="btn btn-green" type="submit">${existing ? 'Speichern' : 'In die Küche legen'}</button></div>
      ${existing ? `<div class="actions">
        <button class="btn btn-ghost" type="button" data-x="half">Hälfte verbraucht</button>
        <button class="btn btn-red" type="button" data-x="used">Aufgebraucht / weg</button>
      </div>` : ''}
    </form>`);
  const f = $('#item-form', body);
  const F = (n) => f.elements[n];

  function updatePreview() {
    const cat = F('category').value;
    const tmp = { category: cat, shape: F('shape').value, name: F('name').value };
    $('#prev-sprite', body).innerHTML = itemSprite(tmp, 4);
    $('#prev-name', body).textContent = F('name').value || '–';
    $('#prev-meta', body).textContent = `${CATS[cat].label} · ${LOCATIONS[F('location').value]}`;
    const exp = F('expiry').value;
    $('#exp-hint', body).textContent = exp ? `${expText(exp)} · übliche Haltbarkeit für ${CATS[cat].label}: ca. ${CATS[cat].days} Tage` : 'ohne Ablaufdatum';
  }
  function applyDefaults() {
    const cat = F('category').value; const name = F('name').value;
    if (!dirty.location) F('location').value = guessLocation(name, cat);
    if (!dirty.expiry) F('expiry').value = addDays(CATS[cat].days);
    updatePreview();
  }
  F('name').addEventListener('input', () => {
    const known = Object.values(state.products).find((p) => norm(p.name) === norm(F('name').value));
    if (!dirty.category) F('category').value = known?.category || guessCategory(F('name').value);
    applyDefaults();
  });
  F('category').addEventListener('change', () => { dirty.category = true; applyDefaults(); });
  F('location').addEventListener('change', () => { dirty.location = true; updatePreview(); });
  F('expiry').addEventListener('change', () => { dirty.expiry = true; updatePreview(); });
  F('shape').addEventListener('change', () => { dirty.shape = true; updatePreview(); });

  if (!existing && (prefill.name || prefill.category)) {
    if (!prefill.category) F('category').value = guessCategory(prefill.name);
    applyDefaults();
  } else updatePreview();

  const scanBtn = $('[data-x=scan]', body);
  if (scanBtn) scanBtn.onclick = () => openScanner((code) => fillFromBarcode(code, f, dirty, applyDefaults));

  f.onsubmit = (e) => {
    e.preventDefault();
    const data = {
      name: F('name').value.trim(), qty: parseNum(F('qty').value), unit: F('unit').value,
      category: F('category').value, location: F('location').value, shape: F('shape').value,
      expiry: F('expiry').value, barcode: F('barcode').value,
    };
    if (!data.name) return;
    if (existing) Object.assign(state.items.find((i) => i.id === existing.id), data);
    else state.items.push({ id: uid(), added: today(), ...data });
    if (data.barcode) state.products[data.barcode] = { name: data.name, category: data.category, qty: data.qty, unit: data.unit, shape: data.shape, location: data.location };
    closeSheet(); commit();
    toast(existing ? 'Gespeichert' : `${data.name} → ${LOCATIONS[data.location]}`);
  };
  if (existing) {
    $('[data-x=used]', body).onclick = () => { state.items = state.items.filter((i) => i.id !== existing.id); closeSheet(); commit(); toast(`${existing.name} entfernt`); };
    $('[data-x=half]', body).onclick = () => {
      const i = state.items.find((x) => x.id === existing.id);
      i.qty = round2((Number(i.qty) || 1) / 2); closeSheet(); commit(); toast(`${i.name}: noch ${fmtQty(i.qty, i.unit)}`);
    };
  }
}

/* ---------- Barcode ---------- */
const OFF_MAP = [
  ['en:canned', 'konserven'], ['en:cheeses', 'kaese'], ['en:butters', 'kaese'], ['en:eggs', 'eier'],
  ['en:yogurts', 'milch'], ['en:creams', 'milch'], ['en:milks', 'milch'], ['en:dairies', 'milch'],
  ['en:fishes', 'fisch'], ['en:seafood', 'fisch'], ['en:sausages', 'fleisch'], ['en:hams', 'fleisch'], ['en:meats', 'fleisch'],
  ['en:spices', 'gewuerze'], ['en:salts', 'gewuerze'], ['en:herbs', 'gewuerze'],
  ['en:honeys', 'aufstrich'], ['en:jams', 'aufstrich'], ['en:spreads', 'aufstrich'],
  ['en:sauces', 'saucen'], ['en:vegetable-oils', 'saucen'], ['en:vinegars', 'saucen'], ['en:condiments', 'saucen'], ['en:broths', 'saucen'],
  ['en:breads', 'brot'], ['en:pastas', 'getreide'], ['en:rices', 'getreide'], ['en:breakfast-cereals', 'getreide'], ['en:cereals-and-their-products', 'getreide'], ['en:legumes', 'getreide'],
  ['en:flours', 'backen'], ['en:sugars', 'backen'], ['en:baking', 'backen'],
  ['en:chocolates', 'snacks'], ['en:biscuits', 'snacks'], ['en:chips', 'snacks'], ['en:sweet-snacks', 'snacks'], ['en:salty-snacks', 'snacks'], ['en:snacks', 'snacks'], ['en:nuts', 'snacks'],
  ['en:waters', 'getraenke'], ['en:juices', 'getraenke'], ['en:beverages', 'getraenke'],
  ['en:fresh-vegetables', 'gemuese'], ['en:vegetables', 'gemuese'], ['en:fruits', 'obst'],
];
function parseOffQuantity(q) {
  const m = String(q || '').toLowerCase().replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l)\b/);
  if (!m) return null;
  let v = Number(m[1]); let u = m[2];
  if (u === 'cl') { v *= 10; u = 'ml'; }
  return { qty: v, unit: u };
}
async function fillFromBarcode(code, f, dirty, applyDefaults) {
  const F = (n) => f.elements[n];
  F('barcode').value = code;
  const known = state.products[code];
  if (known) {
    F('name').value = known.name; F('category').value = known.category; F('qty').value = fmtNum(known.qty); F('unit').value = known.unit;
    if (known.shape) F('shape').value = known.shape;
    if (known.location) { F('location').value = known.location; dirty.location = true; }
    dirty.category = true; applyDefaults(); toast('Bekanntes Produkt erkannt'); return;
  }
  toast('Suche Produkt …');
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_de,generic_name_de,brands,categories_tags,quantity`);
    const data = await res.json();
    if (data.status !== 1 || !data.product) { toast('Produkt nicht gefunden – bitte Namen eintragen'); F('name').focus(); return; }
    const p = data.product;
    const name = (p.product_name_de || p.product_name || p.generic_name_de || '').trim();
    F('name').value = name;
    const tags = p.categories_tags || [];
    let cat = null;
    for (const [tag, c] of OFF_MAP) { if (tags.some((t) => t === tag || t.startsWith(tag + '-') || (tag === 'en:canned' && t.startsWith('en:canned')))) { cat = c; break; } }
    const byName = guessCategory(name);
    if (byName !== 'sonstiges' && (!cat || byName === 'gewuerze')) cat = byName;
    F('category').value = cat || 'sonstiges';
    dirty.category = true;
    const q = parseOffQuantity(p.quantity);
    if (q) { F('qty').value = fmtNum(q.qty); F('unit').value = q.unit; }
    applyDefaults();
    toast(name ? `Gefunden: ${name}` : 'Produkt gefunden – bitte Namen ergänzen');
  } catch (e) {
    toast('Keine Verbindung zu Open Food Facts');
  }
}

let scanStop = null;
function loadScript(src) {
  return new Promise((ok, fail) => {
    if ([...document.scripts].some((s) => s.src === src)) return ok();
    const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s);
  });
}
function closeScanner() {
  if (scanStop) { try { scanStop(); } catch (e) { /* ignore */ } scanStop = null; }
  $('#scanner').hidden = true;
}
async function openScanner(onCode) {
  const ov = $('#scanner'); const video = $('#scan-video'); const status = $('#scan-status');
  ov.hidden = false; $('#scan-code').value = ''; status.textContent = 'Kamera wird gestartet …';
  let done = false;
  const finish = (code) => {
    if (done) return; done = true; closeScanner();
    if (code) { if (navigator.vibrate) navigator.vibrate(60); onCode(String(code).trim()); }
  };
  $('#scan-close').onclick = () => finish(null);
  $('#scan-manual').onsubmit = (e) => { e.preventDefault(); const v = $('#scan-code').value.trim(); if (v) finish(v); };
  if (!navigator.mediaDevices?.getUserMedia) { status.textContent = 'Kamera nicht verfügbar (nur über HTTPS). Code unten eintippen.'; return; }
  try {
    let formats = [];
    if ('BarcodeDetector' in window) { try { formats = await BarcodeDetector.getSupportedFormats(); } catch (e) { formats = []; } }
    const wanted = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'].filter((x) => formats.includes(x));
    if (wanted.length) {
      const det = new BarcodeDetector({ formats: wanted });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (done) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream; await video.play();
      let timer;
      scanStop = () => { clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
      const loop = async () => {
        if (done) return;
        try { const r = await det.detect(video); if (r.length) { finish(r[0].rawValue); return; } } catch (e) { /* weiter */ }
        timer = setTimeout(loop, 180);
      };
      loop();
    } else {
      status.textContent = 'Scanner wird geladen …';
      await loadScript(ZXING_URL);
      if (done) return;
      const reader = new ZXing.BrowserMultiFormatReader();
      scanStop = () => reader.reset();
      await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, (res) => { if (res) finish(res.getText()); });
    }
    if (!done) status.textContent = 'Halte den Barcode in den Rahmen …';
  } catch (e) {
    status.textContent = `Kamera nicht nutzbar (${e.name || e}). Code unten eintippen.`;
  }
}

/* ---------- Rezept-Formular ---------- */
function titleFromUrl(url) {
  try {
    const u = new URL(url);
    let slug = u.pathname.split('/').filter(Boolean).pop() || '';
    slug = slug.replace(/\.html?$/, '').replace(/-\d{5,}$/, '').replace(/-recipe$/, '');
    return slug.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  } catch (e) { return ''; }
}
function ingRow(ing = { qty: '', unit: '', name: '' }) {
  return `<div class="ing-edit-row">
    <input placeholder="Menge" inputmode="decimal" data-k="qty" value="${esc(fmtNum(ing.qty))}">
    <select data-k="unit"><option value="">–</option>${UNITS.map((u) => `<option ${u === ing.unit ? 'selected' : ''}>${u}</option>`).join('')}</select>
    <input placeholder="Zutat" data-k="name" value="${esc(ing.name)}">
    <button type="button" class="icon-btn" data-x="rm" aria-label="Zutat entfernen">X</button>
  </div>`;
}
function openRecipeForm(existing = null) {
  const r = existing || { title: '', url: '', servings: '', ingredients: [], steps: '' };
  const body = openSheet(existing ? 'Rezept bearbeiten' : 'Neues Rezept', `
    <form id="recipe-form" autocomplete="off">
      <label class="field"><span>Link (optional, z. B. Serious Eats)</span><input name="url" type="url" value="${esc(r.url)}" placeholder="https://www.seriouseats.com/…"></label>
      <label class="field"><span>Titel</span><input name="title" required value="${esc(r.title)}"></label>
      <label class="field"><span>Portionen</span><input name="servings" inputmode="numeric" value="${esc(r.servings)}"></label>
      <div class="field"><span>Zutaten</span>
        <div id="ing-rows">${(r.ingredients.length ? r.ingredients : [{}, {}, {}]).map(ingRow).join('')}</div>
        <div class="actions" style="margin-top:0"><button type="button" class="btn btn-ghost btn-small" data-x="add-ing">+ Zutat</button><button type="button" class="btn btn-ghost btn-small" data-x="paste">📋 Als Text einfügen</button></div>
        <div id="paste-box" hidden>
          <textarea id="paste-text" placeholder="Eine Zutat pro Zeile, z. B.&#10;200 g Mehl&#10;2 Eier&#10;1 cup milk"></textarea>
          <button type="button" class="btn btn-small" data-x="parse">Übernehmen</button>
          <p class="hint">Tipp: Die Zutatenliste von Serious Eats kopieren und hier einfügen. Englische Mengen (cups, oz, tbsp) werden umgerechnet. Benenne die Zutaten am besten auf Deutsch, damit sie mit deinem Vorrat abgeglichen werden.</p>
        </div>
      </div>
      <label class="field"><span>Zubereitung (optional)</span><textarea name="steps">${esc(r.steps)}</textarea></label>
      <div class="actions"><button class="btn btn-green" type="submit">Speichern</button></div>
    </form>`);
  const f = $('#recipe-form', body); const rows = $('#ing-rows', body);
  f.elements.url.addEventListener('change', () => { if (!f.elements.title.value && f.elements.url.value) f.elements.title.value = titleFromUrl(f.elements.url.value); });
  rows.addEventListener('click', (e) => { if (e.target.closest('[data-x=rm]')) e.target.closest('.ing-edit-row').remove(); });
  $('[data-x=add-ing]', body).onclick = () => { rows.insertAdjacentHTML('beforeend', ingRow()); $$('.ing-edit-row', rows).pop().querySelector('[data-k=name]').focus(); };
  $('[data-x=paste]', body).onclick = () => { $('#paste-box', body).hidden = false; $('#paste-text', body).focus(); };
  $('[data-x=parse]', body).onclick = () => {
    const lines = $('#paste-text', body).value.split('\n').map((l) => l.trim()).filter(Boolean);
    $$('.ing-edit-row', rows).forEach((row) => { if (!$('[data-k=name]', row).value.trim()) row.remove(); });
    lines.forEach((l) => rows.insertAdjacentHTML('beforeend', ingRow(parseIngredientLine(l))));
    $('#paste-text', body).value = ''; $('#paste-box', body).hidden = true;
    toast(`${lines.length} Zutaten übernommen`);
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const ingredients = $$('.ing-edit-row', rows).map((row) => ({
      qty: parseNum($('[data-k=qty]', row).value) || '', unit: $('[data-k=unit]', row).value, name: $('[data-k=name]', row).value.trim(),
    })).filter((i) => i.name);
    const data = { title: f.elements.title.value.trim(), url: f.elements.url.value.trim(), servings: f.elements.servings.value.trim(), steps: f.elements.steps.value.trim(), ingredients };
    if (existing) Object.assign(state.recipes.find((x) => x.id === existing.id), data);
    else state.recipes.push({ id: uid(), ...data });
    closeSheet(); commit(); toast('Rezept gespeichert');
  };
}

/* ---------- Einstellungen ---------- */
function openSettings() {
  const body = openSheet('Einstellungen', `
    <label class="field"><span>Grundzutaten (gelten immer als vorhanden)</span>
      <input id="staples" value="${esc(state.staples.join(', '))}"><div class="hint">Kommagetrennt, z. B. Wasser, Salz, Pfeffer</div></label>
    <div class="actions"><button class="btn btn-green" data-x="save-staples">Speichern</button></div>
    <h3>Backup</h3>
    <p class="small muted">Deine Daten liegen nur auf diesem Gerät. Sichere sie ab und zu als Datei.</p>
    <div class="actions">
      <button class="btn btn-ghost" data-x="export">⬇ Exportieren</button>
      <button class="btn btn-ghost" data-x="import">⬆ Importieren</button>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
    </div>
    <h3>Sonstiges</h3>
    <div class="actions">
      <button class="btn btn-ghost" data-x="demo">Beispieldaten hinzufügen</button>
      <button class="btn btn-red" data-x="reset">Alles löschen</button>
    </div>
    <p class="small muted">Produktdaten beim Scannen: Open Food Facts (offene Datenbank).</p>`);
  $('[data-x=save-staples]', body).onclick = () => {
    state.staples = $('#staples', body).value.split(',').map((s) => s.trim()).filter(Boolean); commit(); toast('Gespeichert');
  };
  $('[data-x=export]', body).onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `pixel-kueche-backup-${today()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  $('[data-x=import]', body).onclick = () => $('#import-file', body).click();
  $('#import-file', body).onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.items)) throw new Error('kein Backup');
      confirmSheet('Backup importieren?', `<p>${data.items.length} Lebensmittel und ${data.recipes?.length || 0} Rezepte ersetzen deine aktuellen Daten.</p>`, 'Importieren', () => {
        state = { ...defaultState(), ...data }; commit(); toast('Backup geladen');
      });
    } catch (err) { toast('Datei ist kein gültiges Backup'); }
  };
  $('[data-x=demo]', body).onclick = () => { closeSheet(); loadDemo(); };
  $('[data-x=reset]', body).onclick = () => confirmSheet('Alles löschen?', '<p>Alle Lebensmittel, Rezepte und die Einkaufsliste werden gelöscht. Das kann nicht rückgängig gemacht werden.</p>', 'Endgültig löschen', () => {
    state = defaultState(); commit(); toast('Alles gelöscht');
  }, 'btn-red');
}

/* ---------- Demo-Daten ---------- */
function loadDemo() {
  const I = (name, qty, unit, days, extra = {}) => {
    const cat = extra.category || guessCategory(name);
    return { id: uid(), name, qty, unit, category: cat, location: extra.location || guessLocation(name, cat), expiry: days == null ? '' : addDays(days), barcode: '', shape: extra.shape || '', added: today() };
  };
  state.items.push(
    I('Vollmilch', 1, 'l', 3), I('Joghurt', 500, 'g', 6), I('Butter', 250, 'g', 20), I('Gouda', 200, 'g', 1),
    I('Eier', 6, 'Stück', 14), I('Hähnchenbrust', 400, 'g', 1), I('Karotten', 500, 'g', 8), I('Petersilie', 1, 'Bund', 3),
    I('Orangensaft', 1, 'l', 5, { location: 'fridge' }), I('Senf', 200, 'ml', 120, { location: 'fridge' }),
    I('Spaghetti', 500, 'g', 300), I('Basmati-Reis', 1, 'kg', 400), I('Mehl', 1, 'kg', 200), I('Zucker', 500, 'g', 500),
    I('Gehackte Tomaten', 800, 'g', 600), I('Olivenöl', 500, 'ml', 250), I('Honig', 350, 'g', 700),
    I('Zwiebeln', 4, 'Stück', 20), I('Knoblauch', 1, 'Stück', 25), I('Äpfel', 4, 'Stück', 9), I('Toastbrot', 1, 'Pck', 2),
    I('Schokolade', 100, 'g', 90), I('Paprikapulver', 50, 'g', 400), I('Oregano', 20, 'g', 365), I('Zimt', 40, 'g', 365),
    I('Salz', 500, 'g', null), I('Pfeffer', 50, 'g', null), I('Curry', 40, 'g', 300),
  );
  const R = (title, ings, steps, servings = '2') => ({ id: uid(), title, url: '', servings, steps, ingredients: ings.map((l) => parseIngredientLine(l)) });
  state.recipes.push(
    R('Spaghetti Pomodoro', ['250 g Spaghetti', '400 g gehackte Tomaten', '1 Zwiebel', '1 Knoblauch', '2 EL Olivenöl', '1 TL Oregano', '1 Prise Salz'],
      'Zwiebel und Knoblauch fein hacken und in Olivenöl glasig dünsten.\nTomaten und Oregano dazu, 15 Minuten köcheln, salzen.\nSpaghetti al dente kochen und mit der Sauce mischen.'),
    R('Pfannkuchen', ['200 g Mehl', '300 ml Milch', '2 Eier', '1 EL Zucker', '20 g Butter', '1 Prise Salz'],
      'Mehl, Milch, Eier, Zucker und Salz glatt rühren, 10 Minuten quellen lassen.\nIn Butter dünne Pfannkuchen ausbacken.'),
    R('Hähnchen-Paprika-Pfanne', ['400 g Hähnchenbrust', '2 Paprika', '200 g Reis', '1 Zwiebel', '200 ml Sahne', '1 TL Paprikapulver'],
      'Reis kochen. Hähnchen würfeln und scharf anbraten.\nZwiebel und Paprika dazu, mit Sahne ablöschen, mit Paprikapulver würzen.'),
    R('Apfel-Crumble', ['4 Äpfel', '150 g Mehl', '100 g Butter', '80 g Zucker', '1 TL Zimt'],
      'Äpfel schneiden, mit Zimt in eine Form geben.\nMehl, Butter und Zucker zu Streuseln kneten, darüber verteilen.\n30 Minuten bei 180 °C backen.', '4'),
    R('Käse-Omelett mit Kräutern', ['3 Eier', '50 g Gouda', '1 Bund Petersilie', '1 EL Butter'],
      'Eier verquirlen, Käse reiben, Kräuter hacken.\nIn Butter stocken lassen, Käse und Kräuter darauf, zuklappen.', '1'),
  );
  commit(); toast('Beispiel-Küche geladen');
}

/* ---------- Events ---------- */
document.addEventListener('click', (e) => {
  // Dropdown schließen bei Klick außerhalb oder auf einen Eintrag
  const dd = $('#exp-dropdown');
  if (!dd.hidden && !e.target.closest('#btn-exp') && (!e.target.closest('#exp-dropdown') || e.target.closest('[data-act]'))) setExpDropdown(false);
  const t = e.target.closest('[data-act]'); if (!t) return;
  const id = t.dataset.id;
  switch (t.dataset.act) {
    case 'close-spice': setSpice(false); break;
    case 'close-door': setDoor(false); break;
    case 'edit-item': { const it = state.items.find((i) => i.id === id); if (it) openItemForm(it); break; }
    case 'goto-recipes': showView('recipes'); break;
    case 'demo': loadDemo(); break;
    case 'filter': state.listFilter = t.dataset.f; save(); renderList(); break;
    case 'open-recipe': openRecipe(id); break;
    case 'toggle-shop': { const s = state.shopping.find((x) => x.id === id); if (s) { s.done = !s.done; commit(); } break; }
    case 'del-shop': state.shopping = state.shopping.filter((x) => x.id !== id); commit(); break;
    case 'shop-to-stock': shoppingToStock(); break;
    case 'shop-clear': state.shopping = state.shopping.filter((s) => !s.done); commit(); break;
  }
});
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) showView(b.dataset.view); });
$('#fab').addEventListener('click', () => {
  if (currentView === 'recipes') openRecipeForm();
  else if (currentView === 'shopping') { $('#shop-input')?.focus(); }
  else openItemForm();
});
$('#sheet-close').addEventListener('click', closeSheet);
$('#sheet-backdrop').addEventListener('click', (e) => { if (e.target.id === 'sheet-backdrop') closeSheet(); });
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-exp').addEventListener('click', () => setExpDropdown($('#exp-dropdown').hidden));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#scanner').hidden) $('#scan-close').click();
  else if (!$('#sheet-backdrop').hidden) closeSheet();
  else if (!$('#exp-dropdown').hidden) setExpDropdown(false);
  else if (spiceOpen) setSpice(false);
  else if (doorOpen) setDoor(false);
});

$$('.nav-ico').forEach((el) => { el.innerHTML = sprite(el.dataset.ico, '#c8643b', 3); });
$('#btn-settings').innerHTML = sprite('i_gear', '#8fae86', 3);
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (currentView === 'kitchen') renderKitchen(); }, 150); });
render();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

'use strict';
/**
 * TokenTable by WaitLess — Live Multi-Hotel MVP (Premium Edition) v3.0.0
 * -----------------------------------------------------------------------
 * Tagline: "Skip the queue. Save your lunch."
 * Dependency-free Node.js server: built-in modules only, no npm install.
 *
 * Run:   node server.js
 * Env:   PORT=3000  HOST=0.0.0.0  DATA_FILE=./data.json
 *        STAFF_PIN=<master PIN, valid for all hotels; disabled if unset>
 *        STAFF_PIN_SAI_VEG_MESS / STAFF_PIN_ANNACHI_BIRYANI /
 *        STAFF_PIN_MARINA_MEALS / STAFF_PIN_KORA_FOOD_STREET
 *        (per-hotel pilot PINs; documented pilot defaults apply if unset)
 *
 * Core product rules (do not break):
 *   - Customers register/login first, then browse hotels and take a token.
 *   - One active token per customer across ALL hotels.
 *   - Token-only (no food): no payment, 10-minute hold once called.
 *   - Paid food pre-booking (test payment only): 30-minute priority hold
 *     once called; staff may call later tokens while it is outstanding.
 *   - The hold countdown starts ONLY when a token is called. Waiting
 *     tokens have holdExpiresAt=null, no countdown, no auto-cancel.
 *   - Early check-in seats directly on call, with no countdown.
 *   - Called/priority tokens past their hold become no-shows.
 *     Checked-in tokens never expire.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const VERSION = '3.0.0';
const APP_NAME = 'TokenTable by WaitLess';
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'data.json'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY_BYTES = 64 * 1024;
const STARTED_AT = Date.now();
const TOKEN_ONLY_HOLD_MINS = 10;
const PAID_HOLD_MINS = 30;
const CUSTOMER_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const STAFF_SESSION_MS = 12 * 60 * 60 * 1000;
const ACTIVE_STATUSES = ['waiting', 'called', 'priority', 'checked-in', 'priority-checked-in'];
const CROWD_LEVELS = ['less', 'moderate', 'busy', 'full'];

/* Staff PINs: STAFF_PIN is the master PIN (valid for every hotel) and is
 * taken from the environment only — there is no built-in master default.
 * Per-hotel pilot PINs can be overridden by env; the defaults below are
 * pilot values and must be changed before any real hotel pilot. */
const MASTER_PIN = String(process.env.STAFF_PIN || '');
const HOTEL_PIN_ENV = {
  'sai-veg-mess': 'STAFF_PIN_SAI_VEG_MESS',
  'annachi-biryani': 'STAFF_PIN_ANNACHI_BIRYANI',
  'marina-meals': 'STAFF_PIN_MARINA_MEALS',
  'kora-food-street': 'STAFF_PIN_KORA_FOOD_STREET'
};
const HOTEL_PIN_DEFAULTS = {
  'sai-veg-mess': '101010',
  'annachi-biryani': '202020',
  'marina-meals': '303030',
  'kora-food-street': '404040'
};
function hotelPin(hotelId) {
  const envName = HOTEL_PIN_ENV[hotelId];
  const fromEnv = envName ? String(process.env[envName] || '') : '';
  return fromEnv || HOTEL_PIN_DEFAULTS[hotelId] || '';
}
if (!MASTER_PIN) {
  console.warn('[TokenTable] WARNING: STAFF_PIN (master PIN) is not set; master staff login is disabled. Per-hotel pilot PINs still work.');
}

/* ------------------------------------------------------------------ seed */
function menuItem(id, name, price, category, type, bestseller, prepMins, description) {
  return { id, name, price, category, type, bestseller: !!bestseller, prepMins, description, soldOut: false };
}
function seedHotels() {
  return [
    {
      id: 'sai-veg-mess', name: 'Sai Veg Mess', area: 'T. Nagar', cuisine: 'South Indian',
      rating: 4.4, distanceKm: 1.2,
      tagline: 'Hot meals, crisp dosas — skip the lunch queue.',
      openTime: '07:00', closeTime: '22:00', lunchTimings: '11:30 AM – 3:30 PM',
      tables: 12, avgTableMins: 12, eatingMins: 25,
      paused: false, crowdOverride: 'auto',
      gradient: 'linear-gradient(135deg, #f97316, #ef4444)', icon: 'leaf',
      menu: [
        menuItem('meals', 'South Indian Meals', 120, 'Meals', 'veg', true, 10, 'Rice, sambar, poriyal, kootu, curd & appalam'),
        menuItem('veg-biryani', 'Veg Biryani', 160, 'Biryani', 'veg', false, 12, 'Garden vegetables, raita & salna'),
        menuItem('masala-dosa', 'Masala Dosa', 90, 'Tiffin', 'veg', true, 8, 'Crisp dosa, potato masala, chutney & sambar'),
        menuItem('idli', 'Idli (3 pc)', 60, 'Tiffin', 'veg', false, 5, 'Soft idlis with chutney & sambar'),
        menuItem('parotta', 'Parotta + Salna', 110, 'Meals', 'veg', true, 10, 'Flaky parotta with spicy salna'),
        menuItem('pongal', 'Ven Pongal', 70, 'Tiffin', 'veg', false, 6, 'Ghee pongal with pepper & cashew'),
        menuItem('curd-rice', 'Curd Rice', 80, 'Meals', 'veg', false, 5, 'Tempered curd rice with pickle'),
        menuItem('sambar-vadai', 'Sambar Vadai (2 pc)', 50, 'Snacks', 'veg', false, 5, 'Medu vadai soaked in hot sambar'),
        menuItem('lime-juice', 'Fresh Lime Juice', 50, 'Drinks', 'veg', false, 3, 'Sweet or salted, made fresh'),
        menuItem('filter-coffee', 'Filter Coffee', 40, 'Drinks', 'veg', true, 3, 'Strong degree coffee, frothy top')
      ]
    },
    {
      id: 'annachi-biryani', name: 'Annachi Biryani House', area: 'Anna Nagar', cuisine: 'Biryani',
      rating: 4.6, distanceKm: 3.8,
      tagline: 'Dum biryani worth the wait — without the wait.',
      openTime: '11:00', closeTime: '23:00', lunchTimings: '12:00 PM – 3:30 PM',
      tables: 16, avgTableMins: 14, eatingMins: 30,
      paused: false, crowdOverride: 'auto',
      gradient: 'linear-gradient(135deg, #f59e0b, #dc2626)', icon: 'flame',
      menu: [
        menuItem('chicken-biryani', 'Chicken Biryani', 220, 'Biryani', 'non-veg', true, 15, 'Seeraga samba rice, raita & salna'),
        menuItem('mutton-biryani', 'Mutton Biryani', 320, 'Biryani', 'non-veg', true, 18, 'Tender mutton, raita & salna'),
        menuItem('egg-biryani', 'Egg Biryani', 180, 'Biryani', 'non-veg', false, 12, 'Masala eggs over dum rice'),
        menuItem('veg-biryani', 'Veg Biryani', 160, 'Biryani', 'veg', false, 12, 'Garden vegetables, raita & salna'),
        menuItem('chicken-65', 'Chicken 65', 190, 'Starters', 'non-veg', true, 12, 'Spicy deep-fried chicken, curry leaves'),
        menuItem('grill-chicken', 'Grill Chicken (Half)', 260, 'Starters', 'non-veg', false, 20, 'Charcoal grill, mint chutney'),
        menuItem('family-pack', 'Family Biryani Pack', 699, 'Biryani', 'non-veg', false, 25, 'Serves 4, with raita, salna & sweet'),
        menuItem('bread-halwa', 'Bread Halwa', 70, 'Desserts', 'veg', false, 5, 'Warm ghee bread halwa'),
        menuItem('mint-lime', 'Mint Lime Cooler', 60, 'Drinks', 'veg', false, 3, 'Mint, lime & soda'),
        menuItem('sweet-lassi', 'Sweet Lassi', 80, 'Drinks', 'veg', false, 4, 'Thick curd lassi')
      ]
    },
    {
      id: 'marina-meals', name: 'Marina Meals', area: 'Mylapore', cuisine: 'Meals',
      rating: 4.3, distanceKm: 2.6,
      tagline: 'Home-style meals near the temple streets.',
      openTime: '07:30', closeTime: '21:30', lunchTimings: '11:00 AM – 3:00 PM',
      tables: 10, avgTableMins: 10, eatingMins: 20,
      paused: false, crowdOverride: 'auto',
      gradient: 'linear-gradient(135deg, #14b8a6, #2563eb)', icon: 'waves',
      menu: [
        menuItem('full-meals', 'Full Meals', 140, 'Meals', 'veg', true, 10, 'Rice, sambar, rasam, poriyal, curd & appalam'),
        menuItem('mini-meals', 'Mini Meals', 90, 'Meals', 'veg', true, 8, 'Rice, sambar, poriyal & curd'),
        menuItem('sambar-rice', 'Sambar Rice', 80, 'Meals', 'veg', false, 6, 'Hot sambar rice with ghee'),
        menuItem('curd-rice', 'Curd Rice', 70, 'Meals', 'veg', false, 5, 'Tempered curd rice with pickle'),
        menuItem('lemon-rice', 'Lemon Rice', 75, 'Meals', 'veg', false, 6, 'Tangy lemon rice, peanuts & curry leaves'),
        menuItem('pongal', 'Ven Pongal', 65, 'Tiffin', 'veg', false, 6, 'Ghee pongal with pepper & cashew'),
        menuItem('masala-dosa', 'Masala Dosa', 85, 'Tiffin', 'veg', true, 8, 'Crisp dosa, potato masala, chutney & sambar'),
        menuItem('medu-vadai', 'Medu Vadai (2 pc)', 40, 'Snacks', 'veg', false, 5, 'Crisp outside, soft inside'),
        menuItem('filter-coffee', 'Filter Coffee', 40, 'Drinks', 'veg', true, 3, 'Strong degree coffee, frothy top'),
        menuItem('buttermilk', 'Spiced Buttermilk', 35, 'Drinks', 'veg', false, 3, 'Curry leaf & ginger buttermilk')
      ]
    },
    {
      id: 'kora-food-street', name: 'Kora Food Street', area: 'Velachery', cuisine: 'Multi-cuisine',
      rating: 4.5, distanceKm: 5.4,
      tagline: 'Noodles to naan — one token for the whole street.',
      openTime: '11:00', closeTime: '23:00', lunchTimings: '12:00 PM – 4:00 PM',
      tables: 24, avgTableMins: 15, eatingMins: 35,
      paused: false, crowdOverride: 'auto',
      gradient: 'linear-gradient(135deg, #8b5cf6, #ec4899)', icon: 'store',
      menu: [
        menuItem('hakka-noodles', 'Hakka Noodles', 170, 'Chinese', 'veg', true, 12, 'Wok-tossed noodles & crunchy vegetables'),
        menuItem('fried-rice', 'Veg Fried Rice', 160, 'Chinese', 'veg', false, 12, 'Smoky wok rice & spring onion'),
        menuItem('paneer-butter-masala', 'Paneer Butter Masala', 210, 'North Indian', 'veg', true, 15, 'Creamy tomato gravy, soft paneer'),
        menuItem('butter-naan', 'Butter Naan', 50, 'North Indian', 'veg', false, 5, 'Tandoor naan brushed with butter'),
        menuItem('chicken-tikka', 'Chicken Tikka', 240, 'Starters', 'non-veg', true, 18, 'Charred tikka, mint chutney'),
        menuItem('white-sauce-pasta', 'White Sauce Pasta', 220, 'Continental', 'veg', false, 15, 'Creamy pasta, exotic vegetables'),
        menuItem('crispy-burger', 'Crispy Veg Burger', 149, 'Continental', 'veg', false, 10, 'Crunchy patty, cheese & fries'),
        menuItem('veg-momos', 'Veg Momos (8 pc)', 130, 'Chinese', 'veg', false, 10, 'Steamed momos, spicy chutney'),
        menuItem('cold-coffee', 'Cold Coffee', 110, 'Drinks', 'veg', true, 5, 'Blended cold coffee with ice cream'),
        menuItem('brownie', 'Choco Brownie', 99, 'Desserts', 'veg', false, 5, 'Warm brownie, chocolate sauce')
      ]
    }
  ];
}
function seedDb() {
  const hotels = seedHotels();
  const counters = {};
  for (const h of hotels) counters[h.id] = 1;
  return {
    version: 3,
    customers: [],
    sessions: [],
    staffSessions: [],
    hotels,
    tokens: [],
    counters,
    nextId: 1,
    nextCustomerId: 1
  };
}

/* ------------------------------------------------------------- migration */
function normaliseMenuItem(m) {
  return {
    id: String(m.id || ('item-' + crypto.randomBytes(4).toString('hex'))),
    name: cleanText(m.name, 80) || 'Menu item',
    price: Math.max(0, Math.min(100000, Number(m.price) || 0)),
    category: cleanText(m.category || 'Menu', 40) || 'Menu',
    type: m.type === 'non-veg' ? 'non-veg' : 'veg',
    bestseller: !!(m.bestseller ?? m.popular),
    description: cleanText(m.description, 140),
    prepMins: Math.max(1, Math.min(120, Math.floor(Number(m.prepMins) || 10))),
    soldOut: m.soldOut !== undefined ? !!m.soldOut : m.available === false
  };
}
function normaliseHotel(h, seedHotel) {
  const base = seedHotel || {};
  const merged = { ...base, ...h };
  return {
    id: String(merged.id),
    name: cleanText(merged.name, 80) || base.name || 'Hotel',
    area: cleanText(merged.area, 120),
    cuisine: cleanText(merged.cuisine, 60) || base.cuisine || '',
    rating: Math.max(0, Math.min(5, Number(merged.rating) || base.rating || 0)),
    distanceKm: Math.max(0, Number(merged.distanceKm) || base.distanceKm || 0),
    tagline: cleanText(merged.tagline, 140),
    openTime: validTime(merged.openTime) ? merged.openTime : (base.openTime || '11:00'),
    closeTime: validTime(merged.closeTime) ? merged.closeTime : (base.closeTime || '22:00'),
    lunchTimings: cleanText(merged.lunchTimings, 60) || base.lunchTimings || '',
    tables: clampInt(merged.tables, 1, 500, base.tables || 12),
    avgTableMins: clampInt(merged.avgTableMins, 1, 120, base.avgTableMins || 12),
    eatingMins: clampInt(merged.eatingMins, 5, 120, base.eatingMins || 25),
    paused: !!merged.paused,
    crowdOverride: ['auto', ...CROWD_LEVELS].includes(merged.crowdOverride) ? merged.crowdOverride : 'auto',
    gradient: cleanText(merged.gradient, 160) || base.gradient || 'linear-gradient(135deg, #f97316, #ef4444)',
    icon: cleanText(merged.icon, 40) || base.icon || 'store',
    menu: Array.isArray(merged.menu) ? merged.menu.map(normaliseMenuItem) : (base.menu || [])
  };
}
function normaliseToken(t) {
  const items = (Array.isArray(t.items) ? t.items : []).map(i => {
    const price = Math.max(0, Number(i.price) || 0);
    const qty = clampInt(i.qty, 1, 20, 1);
    return { id: String(i.id), name: cleanText(i.name, 80), price, qty, lineTotal: price * qty };
  });
  const total = t.total !== undefined ? Math.max(0, Number(t.total) || 0)
    : items.reduce((s, i) => s + i.lineTotal, 0);
  let status = String(t.status || 'waiting');
  let reason = t.reason || t.cancelReason || null;
  // v2 stored no-shows as cancelled + a no-show cancelReason.
  if (status === 'cancelled' && /no-show/.test(String(reason || ''))) status = 'no-show';
  if (![...ACTIVE_STATUSES, 'seated', 'cancelled', 'no-show'].includes(status)) status = 'waiting';
  const paymentStatus = ['none', 'paid-test'].includes(t.paymentStatus)
    ? t.paymentStatus
    : (t.paid === true || t.paymentStatus === 'paid' ? 'paid-test' : 'none');
  return {
    id: Number(t.id) || 0,
    number: Number(t.number) || Number(t.id) || 0,
    hotelId: String(t.hotelId || 'sai-veg-mess'),
    customerId: t.customerId || null,
    name: cleanText(t.name, 60) || 'Guest',
    mobile: cleanMobile(t.mobile),
    partySize: clampInt(t.partySize ?? t.party, 1, 20, 1),
    items,
    total,
    paymentStatus,
    paymentMethod: t.paymentMethod || null,
    holdMins: Number(t.holdMins) || (paymentStatus === 'paid-test' ? PAID_HOLD_MINS : TOKEN_ONLY_HOLD_MINS),
    status,
    checkedInEarly: !!(t.checkedInEarly ?? t.checkedIn),
    source: t.source === 'walk-in' ? 'walk-in' : 'online',
    createdAt: Number(t.createdAt) || Date.now(),
    calledAt: t.calledAt || null,
    holdExpiresAt: t.holdExpiresAt || null,
    seatedAt: t.seatedAt || null,
    finishedAt: t.finishedAt || null,
    reason: reason || null
  };
}
/** Upgrade a v2 data file ({hotel, menu, tokens, nextToken, bookingPaused})
 *  to the v3 multi-hotel schema, preserving the pilot hotel and tokens. */
function migrateV2(old) {
  const db = seedDb();
  const sai = db.hotels.find(h => h.id === 'sai-veg-mess');
  const oldHotel = old.hotel || {};
  if (oldHotel.name) sai.name = cleanText(oldHotel.name, 80);
  if (oldHotel.area) sai.area = cleanText(oldHotel.area, 120);
  if (oldHotel.tagline) sai.tagline = cleanText(oldHotel.tagline, 140);
  sai.tables = clampInt(oldHotel.tables, 1, 500, sai.tables);
  sai.avgTableMins = clampInt(oldHotel.avgTableMins, 1, 120, sai.avgTableMins);
  sai.eatingMins = clampInt(oldHotel.eatingMins, 5, 120, sai.eatingMins);
  sai.paused = !!old.bookingPaused;
  if (Array.isArray(old.menu) && old.menu.length) sai.menu = old.menu.map(normaliseMenuItem);
  db.tokens = (Array.isArray(old.tokens) ? old.tokens : []).map(t =>
    normaliseToken({ ...t, hotelId: 'sai-veg-mess', customerId: null }));
  db.counters['sai-veg-mess'] = Math.max(1, Number(old.nextToken) || 1,
    ...db.tokens.map(t => t.number + 1));
  db.nextId = Math.max(1, ...db.tokens.map(t => t.id + 1));
  console.log('[TokenTable] Migrated v2 data file to v3 schema (' + db.tokens.length + ' tokens preserved).');
  return db;
}
function normaliseV3(parsed) {
  const db = seedDb();
  const seedById = Object.fromEntries(db.hotels.map(h => [h.id, h]));
  const stored = Array.isArray(parsed.hotels) ? parsed.hotels : [];
  db.hotels = stored.map(h => normaliseHotel(h, seedById[h.id]));
  for (const seedHotel of seedHotels()) {
    if (!db.hotels.find(h => h.id === seedHotel.id)) db.hotels.push(seedHotel);
  }
  db.customers = Array.isArray(parsed.customers) ? parsed.customers : [];
  db.sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
  db.staffSessions = Array.isArray(parsed.staffSessions) ? parsed.staffSessions : [];
  db.tokens = (Array.isArray(parsed.tokens) ? parsed.tokens : []).map(normaliseToken);
  db.counters = { ...db.counters, ...(parsed.counters || {}) };
  for (const h of db.hotels) {
    const maxNumber = Math.max(0, ...db.tokens.filter(t => t.hotelId === h.id).map(t => t.number));
    db.counters[h.id] = Math.max(1, Number(db.counters[h.id]) || 1, maxNumber + 1);
  }
  db.nextId = Math.max(1, Number(parsed.nextId) || 1, ...db.tokens.map(t => t.id + 1));
  db.nextCustomerId = Math.max(1, Number(parsed.nextCustomerId) || 1);
  return db;
}

let db;
function save() {
  const tmp = DATA_FILE + '.tmp';
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE); // atomic replace
}
function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (parsed && parsed.version === 3 && Array.isArray(parsed.hotels)) db = normaliseV3(parsed);
    else if (parsed && (parsed.hotel || Array.isArray(parsed.menu) || Array.isArray(parsed.tokens))) db = migrateV2(parsed);
    else throw new Error('unrecognised data file');
    save();
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[TokenTable] Could not load data file (' + e.message + '); starting fresh.');
    db = seedDb();
    save();
  }
}

/* -------------------------------------------------------------- helpers */
const now = () => Date.now();
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function safeEqual(a, b) {
  // Hash both sides first so timingSafeEqual always sees equal-length buffers.
  return crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
}
function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanMobile(m) {
  let d = String(m || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}
const validMobile = (m) => /^[6-9]\d{9}$/.test(m);
function validTime(v) {
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}
function clampInt(v, min, max, fallback) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}
const isActive = (t) => ACTIVE_STATUSES.includes(t.status);
const hotelById = (id) => db.hotels.find(h => h.id === String(id || ''));
const httpError = (code, message) => Object.assign(new Error(message), { code });

load();

/* ------------------------------------------------------- passwords/auth */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return 'scrypt$' + salt + '$' + derived;
}
const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const derived = crypto.scryptSync(password, parts[1], 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(parts[2], 'hex');
  return expected.length === derived.length && crypto.timingSafeEqual(derived, expected);
}
function newSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}
function bearerToken(req) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}
function customerFromReq(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const session = db.sessions.find(s => safeEqual(s.tokenHash, hash(token)) && s.expiresAt > now());
  if (!session) return null;
  return db.customers.find(c => c.id === session.customerId) || null;
}
function staffFromReq(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const session = db.staffSessions.find(s => safeEqual(s.tokenHash, hash(token)) && s.expiresAt > now());
  return session || null;
}
const customerView = (c) => ({ id: c.id, name: c.name, mobile: c.mobile });

/* ---------------------------------------------------------- rate limits */
const buckets = new Map();
function bucketHits(key, windowMs) {
  const t = now();
  const arr = (buckets.get(key) || []).filter(x => t - x < windowMs);
  buckets.set(key, arr);
  return arr;
}
/** Count this attempt; returns true when the limit is exceeded. */
function rateLimited(key, limit, windowMs) {
  const arr = bucketHits(key, windowMs);
  arr.push(now());
  if (buckets.size > 5000) buckets.clear(); // crude memory guard
  return arr.length > limit;
}
/** Failure-based limiting (login / PIN): check first, record on failure. */
function failureLimited(key, limit, windowMs) {
  return bucketHits(key, windowMs).length >= limit;
}
function recordFailure(key, windowMs) {
  bucketHits(key, windowMs).push(now());
  if (buckets.size > 5000) buckets.clear();
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();

/* ------------------------------------------------------------- queueing */
/** Expire ONLY called/priority tokens past their hold. Waiting tokens and
 *  checked-in tokens never expire. Also prunes expired sessions. */
function sweep() {
  let changed = false;
  for (const t of db.tokens) {
    if ((t.status === 'called' || t.status === 'priority') &&
        t.holdExpiresAt && now() > t.holdExpiresAt) {
      t.status = 'no-show';
      t.reason = 'hold-expired';
      t.finishedAt = now();
      // holdExpiresAt is kept so the customer can see when it lapsed.
      changed = true;
    }
  }
  const beforeSessions = db.sessions.length + db.staffSessions.length;
  db.sessions = db.sessions.filter(s => s.expiresAt > now());
  db.staffSessions = db.staffSessions.filter(s => s.expiresAt > now());
  if (db.sessions.length + db.staffSessions.length !== beforeSessions) changed = true;
  if (changed) save();
  return changed;
}
setInterval(sweep, 5000).unref();

function partiesAhead(token) {
  if (!isActive(token)) return 0;
  return db.tokens.filter(t => t.hotelId === token.hotelId && t.id < token.id &&
    ['waiting', 'called', 'priority'].includes(t.status)).length;
}
function estimatedWaitMins(hotel, waitingCount) {
  return Math.ceil(waitingCount * Math.max(1, hotel.avgTableMins) / Math.max(1, hotel.tables));
}
function crowdFor(hotel) {
  const hotelTokens = db.tokens.filter(t => t.hotelId === hotel.id);
  const waiting = hotelTokens.filter(t => t.status === 'waiting').length;
  const calledTokens = hotelTokens.filter(t => t.status === 'called' || t.status === 'priority');
  let level;
  if (hotel.crowdOverride && hotel.crowdOverride !== 'auto') level = hotel.crowdOverride;
  else if (waiting <= 2) level = 'less';
  else if (waiting <= 5) level = 'moderate';
  else if (waiting <= 9) level = 'busy';
  else level = 'full';
  const labels = { less: 'Less crowd', moderate: 'Moderate crowd', busy: 'Busy', full: 'Full — long wait' };
  const nowCallingToken = calledTokens.length
    ? calledTokens.reduce((a, b) => (b.calledAt || 0) > (a.calledAt || 0) ? b : a)
    : null;
  return {
    level,
    label: labels[level],
    waiting,
    called: calledTokens.length,
    nowCalling: nowCallingToken ? nowCallingToken.number : null,
    estimatedWaitMins: estimatedWaitMins(hotel, waiting),
    tablesPerHour: Math.max(1, Math.round(hotel.tables * 60 / Math.max(1, hotel.avgTableMins)))
  };
}
function hotelSummary(hotel) {
  return {
    id: hotel.id, name: hotel.name, area: hotel.area, cuisine: hotel.cuisine,
    rating: hotel.rating, distanceKm: hotel.distanceKm, tagline: hotel.tagline,
    openTime: hotel.openTime, closeTime: hotel.closeTime, lunchTimings: hotel.lunchTimings,
    tables: hotel.tables, avgTableMins: hotel.avgTableMins, eatingMins: hotel.eatingMins,
    paused: !!hotel.paused, crowdOverride: hotel.crowdOverride || 'auto',
    crowd: crowdFor(hotel),
    gradient: hotel.gradient, icon: hotel.icon
  };
}
function menuView(hotel) {
  return hotel.menu.map(m => ({ ...m, available: !m.soldOut }));
}
function hotelDetail(hotel) {
  return {
    ...hotelSummary(hotel),
    menu: menuView(hotel),
    categories: [...new Set(hotel.menu.map(m => m.category || 'Menu'))],
    settings: {
      name: hotel.name, area: hotel.area, tagline: hotel.tagline,
      openTime: hotel.openTime, closeTime: hotel.closeTime, lunchTimings: hotel.lunchTimings,
      tables: hotel.tables, avgTableMins: hotel.avgTableMins, eatingMins: hotel.eatingMins,
      paused: !!hotel.paused, crowdOverride: hotel.crowdOverride || 'auto'
    }
  };
}
function tokenView(t) {
  const hotel = hotelById(t.hotelId);
  const ahead = partiesAhead(t);
  return {
    id: t.id,
    number: t.number,
    hotelId: t.hotelId,
    hotelName: hotel ? hotel.name : '',
    customerId: t.customerId || null,
    name: t.name,
    mobile: t.mobile,
    partySize: t.partySize,
    party: t.partySize,
    items: t.items,
    total: t.total,
    paymentStatus: t.paymentStatus,
    paymentMethod: t.paymentMethod || null,
    holdMins: t.holdMins,
    status: t.status,
    checkedInEarly: !!t.checkedInEarly,
    checkedIn: !!t.checkedInEarly || t.status === 'checked-in' || t.status === 'priority-checked-in',
    source: t.source || 'online',
    createdAt: t.createdAt,
    calledAt: t.calledAt || null,
    holdExpiresAt: t.holdExpiresAt || null, // null while waiting = hold not started
    seatedAt: t.seatedAt || null,
    finishedAt: t.finishedAt || null,
    reason: t.reason || null,
    cancelReason: t.reason || null,
    partiesAhead: ahead,
    position: isActive(t) ? ahead + 1 : null,
    estimatedWaitMins: t.status === 'waiting' && hotel
      ? Math.ceil(ahead * Math.max(1, hotel.avgTableMins) / Math.max(1, hotel.tables))
      : 0
  };
}
function kitchenSummary(hotelId) {
  const byItem = new Map();
  for (const t of db.tokens.filter(t => t.hotelId === hotelId && isActive(t))) {
    for (const i of t.items || []) {
      const row = byItem.get(i.id) || { id: i.id, name: i.name, qty: 0, tokens: 0, value: 0 };
      row.qty += i.qty; row.tokens += 1; row.value += i.price * i.qty;
      byItem.set(i.id, row);
    }
  }
  return [...byItem.values()].sort((a, b) => b.qty - a.qty);
}
function countsFor(hotelId) {
  const tokens = db.tokens.filter(t => t.hotelId === hotelId);
  const seated = tokens.filter(t => t.status === 'seated');
  const waitSamples = seated.filter(t => t.seatedAt && t.createdAt)
    .map(t => (t.seatedAt - t.createdAt) / 60000);
  const finished = tokens.filter(t => ['seated', 'cancelled', 'no-show'].includes(t.status)).length;
  const kitchen = kitchenSummary(hotelId);
  return {
    issued: tokens.length,
    waiting: tokens.filter(t => t.status === 'waiting').length,
    called: tokens.filter(t => t.status === 'called').length,
    priority: tokens.filter(t => t.status === 'priority').length,
    seated: seated.length,
    noShows: tokens.filter(t => t.status === 'no-show').length,
    cancelled: tokens.filter(t => t.status === 'cancelled').length,
    preBookedValue: tokens.filter(t => t.status !== 'cancelled').reduce((s, t) => s + (t.total || 0), 0),
    paidValue: tokens.filter(t => t.paymentStatus === 'paid-test' && t.status !== 'cancelled')
      .reduce((s, t) => s + (t.total || 0), 0),
    guestsSeated: seated.reduce((s, t) => s + (t.partySize || 1), 0),
    avgWaitMins: waitSamples.length
      ? Math.round(waitSamples.reduce((a, b) => a + b, 0) / waitSamples.length) : null,
    completionPct: finished ? Math.round((seated.length / finished) * 100) : null,
    online: tokens.filter(t => t.source !== 'walk-in').length,
    walkIns: tokens.filter(t => t.source === 'walk-in').length,
    kitchenItems: kitchen.reduce((s, i) => s + i.qty, 0)
  };
}
function issueToken({ hotel, customerId, name, mobile, partySize, items, total, paymentStatus, paymentMethod, holdMins, source, checkedInEarly }) {
  const token = {
    id: db.nextId++,
    number: db.counters[hotel.id]++,
    hotelId: hotel.id,
    customerId: customerId || null,
    name, mobile, partySize,
    items, total,
    paymentStatus,
    paymentMethod: paymentMethod || null,
    holdMins,
    status: 'waiting',
    checkedInEarly: !!checkedInEarly,
    source: source || 'online',
    createdAt: now(),
    calledAt: null,
    holdExpiresAt: null,
    seatedAt: null,
    finishedAt: null,
    reason: null
  };
  db.tokens.push(token);
  save();
  return token;
}

/* ----------------------------------------------------------------- http */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join('; ')
};
function send(res, code, obj) {
  res.writeHead(code, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        // Discard the rest instead of destroying the socket, so the 413
        // response can still be delivered to the client.
        tooLarge = true;
        chunks.length = 0;
        if (size > 10 * 1024 * 1024) req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return reject(httpError(413, 'Request body too large.'));
      const data = Buffer.concat(chunks).toString('utf8');
      if (!data) return resolve({});
      try {
        const parsed = JSON.parse(data);
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch (_) {
        reject(httpError(400, 'Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}
function parsePartySize(value) {
  if (value === undefined || value === null || value === '') return 1;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 20) throw httpError(400, 'Party size must be between 1 and 20.');
  return n;
}
const CARD_FIELD_RE = /card|cvv|cvc|expiry|exp_?(month|year)|pan|upi_?pin|otp/i;
function rejectCardFields(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    if (CARD_FIELD_RE.test(key)) {
      throw httpError(400, 'Do not send card or PIN details. Test payment only — choose a payment method.');
    }
  }
}

const server = http.createServer(async (req, res) => {
  try {
    sweep();
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const method = req.method;

    if (p === '/health' && (method === 'GET' || method === 'HEAD')) {
      const body = { ok: true, app: APP_NAME, version: VERSION, uptimeSecs: Math.floor((now() - STARTED_AT) / 1000), serverTime: now() };
      if (method === 'HEAD') { res.writeHead(200, SECURITY_HEADERS); return res.end(); }
      return send(res, 200, body);
    }
    if (p === '/favicon.ico') { res.writeHead(204, SECURITY_HEADERS); return res.end(); }

    /* ---------------------------------------------------------- auth */
    if (p === '/api/auth/register' && method === 'POST') {
      if (rateLimited('register:' + clientIp(req), 30, 60 * 60 * 1000)) {
        return send(res, 429, { error: 'Too many registrations. Please wait a while.' });
      }
      const b = await readBody(req);
      const name = cleanText(b.name, 60);
      const mobile = cleanMobile(b.mobile);
      const password = typeof b.password === 'string' ? b.password : '';
      if (!name) return send(res, 400, { error: 'Name is required.' });
      if (!validMobile(mobile)) return send(res, 400, { error: 'Enter a valid 10-digit mobile number.' });
      if (password.length < 6 || password.length > 64) {
        return send(res, 400, { error: 'Password must be 6 to 64 characters.' });
      }
      if (db.customers.find(c => c.mobile === mobile)) {
        return send(res, 409, { error: 'This mobile is already registered. Please log in.' });
      }
      const customer = {
        id: 'cust_' + (db.nextCustomerId++),
        name, mobile,
        passwordHash: hashPassword(password),
        createdAt: now()
      };
      db.customers.push(customer);
      const token = newSessionToken();
      db.sessions.push({ tokenHash: hash(token), customerId: customer.id, createdAt: now(), expiresAt: now() + CUSTOMER_SESSION_MS });
      save();
      return send(res, 201, { token, customer: customerView(customer) });
    }
    if (p === '/api/auth/login' && method === 'POST') {
      const b = await readBody(req);
      const mobile = cleanMobile(b.mobile);
      const password = typeof b.password === 'string' ? b.password : '';
      const failKey = 'login-fail:' + clientIp(req) + ':' + mobile;
      if (failureLimited(failKey, 20, 10 * 60 * 1000)) {
        return send(res, 429, { error: 'Too many failed login attempts. Wait 10 minutes.' });
      }
      const customer = db.customers.find(c => c.mobile === mobile);
      // Verify against a dummy hash for unknown mobiles so timing and the
      // error message reveal nothing about whether the mobile exists.
      const ok = verifyPassword(password, customer ? customer.passwordHash : DUMMY_PASSWORD_HASH);
      if (!customer || !ok) {
        recordFailure(failKey, 10 * 60 * 1000);
        return send(res, 401, { error: 'Invalid mobile or password.' });
      }
      const token = newSessionToken();
      db.sessions.push({ tokenHash: hash(token), customerId: customer.id, createdAt: now(), expiresAt: now() + CUSTOMER_SESSION_MS });
      save();
      return send(res, 200, { token, customer: customerView(customer) });
    }
    if (p === '/api/auth/me' && method === 'GET') {
      const customer = customerFromReq(req);
      if (!customer) return send(res, 401, { error: 'Please log in.' });
      return send(res, 200, { customer: customerView(customer) });
    }
    if (p === '/api/auth/logout' && method === 'POST') {
      const customer = customerFromReq(req);
      if (!customer) return send(res, 401, { error: 'Please log in.' });
      const tokenHash = hash(bearerToken(req));
      db.sessions = db.sessions.filter(s => !safeEqual(s.tokenHash, tokenHash));
      save();
      return send(res, 200, { ok: true });
    }

    /* -------------------------------------------------------- hotels */
    if (p === '/api/hotels' && method === 'GET') {
      const customer = customerFromReq(req);
      if (!customer) return send(res, 401, { error: 'Please log in to see hotels.' });
      return send(res, 200, { hotels: db.hotels.map(hotelSummary), serverTime: now() });
    }
    const hotelMatch = p.match(/^\/api\/hotels\/([\w-]+)$/);
    if (hotelMatch && method === 'GET') {
      const customer = customerFromReq(req);
      if (!customer) return send(res, 401, { error: 'Please log in to see hotels.' });
      const hotel = hotelById(hotelMatch[1]);
      if (!hotel) return send(res, 404, { error: 'Hotel not found.' });
      return send(res, 200, { hotel: hotelDetail(hotel), serverTime: now() });
    }

    /* -------------------------------------------------------- tokens */
    if (p === '/api/tokens' && method === 'POST') {
      const customer = customerFromReq(req);
      if (!customer) return send(res, 401, { error: 'Please log in to take a token.' });
      if (rateLimited('token:' + customer.id, 30, 10 * 60 * 1000)) {
        return send(res, 429, { error: 'Too many token requests. Please wait a few minutes.' });
      }
      const b = await readBody(req);
      rejectCardFields(b);
      const hotel = hotelById(b.hotelId);
      if (!hotel) return send(res, 404, { error: 'Hotel not found.' });
      if (hotel.paused) return send(res, 409, { error: 'Token booking is paused by this hotel right now.' });
      const duplicate = db.tokens.find(t => t.customerId === customer.id && isActive(t));
      if (duplicate) {
        const dupHotel = hotelById(duplicate.hotelId);
        return send(res, 409, {
          error: 'You already have active token ' + duplicate.number +
            (dupHotel ? ' at ' + dupHotel.name : '') + '. One active token at a time.'
        });
      }
      const partySize = parsePartySize(b.partySize ?? b.party);
      if (b.items !== undefined && !Array.isArray(b.items)) {
        return send(res, 400, { error: 'Items must be a list.' });
      }
      const items = [];
      for (const raw of (b.items || []).slice(0, 50)) {
        const menuItem = hotel.menu.find(m => m.id === String(raw && raw.id));
        if (!menuItem) return send(res, 400, { error: 'One selected item is not on this hotel menu.' });
        const qty = Number(raw && raw.qty);
        if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
          return send(res, 400, { error: 'Item quantity must be between 1 and 20.' });
        }
        if (menuItem.soldOut) return send(res, 409, { error: menuItem.name + ' is sold out.' });
        const existing = items.find(i => i.id === menuItem.id);
        if (existing) {
          existing.qty = Math.min(20, existing.qty + qty);
          existing.lineTotal = existing.price * existing.qty;
        } else {
          items.push({ id: menuItem.id, name: menuItem.name, price: menuItem.price, qty, lineTotal: menuItem.price * qty });
        }
      }
      const total = items.reduce((s, i) => s + i.lineTotal, 0);
      let paymentStatus = 'none';
      let paymentMethod = null;
      let holdMins = TOKEN_ONLY_HOLD_MINS;
      if (items.length) {
        // Food pre-booking must be paid (test payment only in this pilot).
        if (!b.payment || typeof b.payment !== 'object') {
          return send(res, 400, { error: 'Payment is required to pre-book food. Choose a test payment method.' });
        }
        rejectCardFields(b.payment);
        if (!['test-upi', 'test-card'].includes(b.payment.method)) {
          return send(res, 400, { error: 'Choose a test payment method: test-upi or test-card.' });
        }
        paymentStatus = 'paid-test';
        paymentMethod = b.payment.method;
        holdMins = PAID_HOLD_MINS;
      }
      const token = issueToken({
        hotel, customerId: customer.id, name: customer.name, mobile: customer.mobile,
        partySize, items, total, paymentStatus, paymentMethod, holdMins, source: 'online'
      });
      return send(res, 201, { token: tokenView(token) });
    }
    if (p === '/api/my-token' && method === 'GET') {
      const customer = customerFromReq(req);
      if (!customer) return send(res, 401, { error: 'Please log in.' });
      const mine = db.tokens.filter(t => t.customerId === customer.id);
      const activeToken = mine.find(isActive);
      let token = activeToken || null;
      if (!token) {
        const today = new Date().toDateString();
        const todays = mine.filter(t => new Date(t.createdAt).toDateString() === today);
        token = todays.length ? todays.reduce((a, b) => b.id > a.id ? b : a) : null;
      }
      return send(res, 200, { token: token ? tokenView(token) : null, serverTime: now() });
    }
    if ((p === '/api/my-token/checkin' || p === '/api/my-token/cancel') && method === 'POST') {
      const customer = customerFromReq(req);
      if (!customer) return send(res, 401, { error: 'Please log in.' });
      await readBody(req); // drain/validate body even though it is unused
      const token = db.tokens.find(t => t.customerId === customer.id && isActive(t));
      if (!token) return send(res, 404, { error: 'No active token found.' });
      if (p.endsWith('/checkin')) {
        if (token.status === 'waiting') token.checkedInEarly = true; // stays waiting, seats directly on call
        else if (token.status === 'called') token.status = 'checked-in';
        else if (token.status === 'priority') token.status = 'priority-checked-in';
        // checked-in / priority-checked-in: idempotent
        save();
        return send(res, 200, { token: tokenView(token) });
      }
      token.status = 'cancelled';
      token.reason = 'customer-cancelled';
      token.finishedAt = now();
      save();
      return send(res, 200, { token: tokenView(token) });
    }

    /* --------------------------------------------------------- staff */
    if (p === '/api/staff/login' && method === 'POST') {
      const b = await readBody(req);
      const hotel = hotelById(b.hotelId);
      if (!hotel) return send(res, 404, { error: 'Hotel not found.' });
      const pin = String(b.pin ?? '');
      const failKey = 'staff-pin-fail:' + clientIp(req) + ':' + hotel.id;
      if (failureLimited(failKey, 20, 10 * 60 * 1000)) {
        return send(res, 429, { error: 'Too many wrong PIN attempts. Wait 10 minutes.' });
      }
      const isMaster = !!MASTER_PIN && !!pin && safeEqual(pin, MASTER_PIN);
      const isHotelPin = !!pin && safeEqual(pin, hotelPin(hotel.id));
      if (!isMaster && !isHotelPin) {
        recordFailure(failKey, 10 * 60 * 1000);
        return send(res, 401, { error: 'Wrong staff PIN for this hotel.' });
      }
      const token = newSessionToken();
      db.staffSessions.push({
        tokenHash: hash(token), hotelId: hotel.id, master: isMaster,
        createdAt: now(), expiresAt: now() + STAFF_SESSION_MS
      });
      save();
      return send(res, 200, { token, hotel: { id: hotel.id, name: hotel.name }, master: isMaster });
    }
    if (p.startsWith('/api/staff/')) {
      const session = staffFromReq(req);
      if (!session) return send(res, 401, { error: 'Staff login required.' });
      const hotel = hotelById(session.hotelId);
      if (!hotel) return send(res, 404, { error: 'Hotel not found.' });
      const b = method === 'POST' || method === 'PUT' ? await readBody(req) : {};
      const staffState = () => ({
        hotel: hotelDetail(hotel),
        queue: db.tokens.filter(t => t.hotelId === hotel.id && isActive(t))
          .sort((a, b2) => a.id - b2.id).map(tokenView),
        counts: countsFor(hotel.id),
        kitchen: kitchenSummary(hotel.id),
        serverTime: now()
      });

      if (p === '/api/staff/state' && method === 'GET') return send(res, 200, staffState());

      if (p === '/api/staff/report.csv' && method === 'GET') {
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="tokentable-' + hotel.id + '-report.csv"',
          'Cache-Control': 'no-store'
        });
        return res.end(reportCsv(hotel));
      }

      if (p === '/api/staff/next' && method === 'POST') {
        const hotelTokens = db.tokens.filter(t => t.hotelId === hotel.id)
          .sort((a, b2) => a.id - b2.id);
        // 1) A paid priority customer who has arrived seats first.
        let token = hotelTokens.find(t => t.status === 'priority-checked-in');
        // 2) Then a token-only customer who arrived after being called.
        if (!token) token = hotelTokens.find(t => t.status === 'checked-in');
        if (token) {
          token.status = 'seated';
          token.seatedAt = now();
          token.holdExpiresAt = null;
          save();
          return send(res, 200, { ok: true, action: 'seated', token: tokenView(token) });
        }
        // 3) Otherwise call the front waiting token. Outstanding called /
        //    priority tokens never block calling the next table.
        token = hotelTokens.find(t => t.status === 'waiting');
        if (!token) return send(res, 200, { ok: true, action: 'none', token: null });
        token.calledAt = now();
        if (token.checkedInEarly) {
          // Already at the hotel: seat directly, no countdown.
          token.status = 'seated';
          token.seatedAt = now();
          token.holdExpiresAt = null;
          save();
          return send(res, 200, { ok: true, action: 'seated', token: tokenView(token) });
        }
        if (token.paymentStatus === 'paid-test') {
          token.status = 'priority';
          token.holdExpiresAt = token.calledAt + PAID_HOLD_MINS * 60 * 1000;
          save();
          return send(res, 200, { ok: true, action: 'priority', token: tokenView(token) });
        }
        token.status = 'called';
        token.holdExpiresAt = token.calledAt + TOKEN_ONLY_HOLD_MINS * 60 * 1000;
        save();
        return send(res, 200, { ok: true, action: 'called', token: tokenView(token) });
      }

      if (['/api/staff/seated', '/api/staff/no-show', '/api/staff/cancel'].includes(p) && method === 'POST') {
        const token = db.tokens.find(t => t.id === Number(b.tokenId) && t.hotelId === hotel.id);
        if (!token) return send(res, 404, { error: 'Token not found for this hotel.' });
        if (!isActive(token)) return send(res, 409, { error: 'Token is already ' + token.status + '.' });
        if (p === '/api/staff/seated') {
          token.status = 'seated';
          token.seatedAt = now();
          token.holdExpiresAt = null;
        } else if (p === '/api/staff/no-show') {
          token.status = 'no-show';
          token.reason = 'staff-no-show';
          token.finishedAt = now();
        } else {
          token.status = 'cancelled';
          token.reason = 'staff-cancelled';
          token.finishedAt = now();
        }
        save();
        return send(res, 200, { ok: true, token: tokenView(token) });
      }

      if (p === '/api/staff/walkin' && method === 'POST') {
        const name = cleanText(b.name, 60) || 'Walk-in';
        const mobile = cleanMobile(b.mobile);
        if (b.mobile && !validMobile(mobile)) {
          return send(res, 400, { error: 'Enter a valid 10-digit mobile number or leave it blank.' });
        }
        const partySize = parsePartySize(b.partySize ?? b.party);
        const token = issueToken({
          hotel, customerId: null, name, mobile, partySize,
          items: [], total: 0, paymentStatus: 'none', paymentMethod: null,
          holdMins: TOKEN_ONLY_HOLD_MINS, source: 'walk-in', checkedInEarly: true
        });
        return send(res, 201, { ok: true, token: tokenView(token) });
      }

      if (p === '/api/staff/pause' && method === 'POST') {
        if (typeof b.paused !== 'boolean') return send(res, 400, { error: 'paused must be true or false.' });
        hotel.paused = b.paused;
        save();
        return send(res, 200, { ok: true, paused: hotel.paused, hotel: hotelSummary(hotel) });
      }
      if (p === '/api/staff/crowd' && method === 'POST') {
        if (!['auto', ...CROWD_LEVELS].includes(b.crowdOverride)) {
          return send(res, 400, { error: 'crowdOverride must be auto, less, moderate, busy or full.' });
        }
        hotel.crowdOverride = b.crowdOverride;
        save();
        return send(res, 200, { ok: true, crowdOverride: hotel.crowdOverride, hotel: hotelSummary(hotel) });
      }
      if (p === '/api/staff/menu/toggle' && method === 'POST') {
        const item = hotel.menu.find(m => m.id === String(b.id || ''));
        if (!item) return send(res, 404, { error: 'Menu item not found.' });
        item.soldOut = !item.soldOut;
        save();
        return send(res, 200, { ok: true, item: { ...item, available: !item.soldOut } });
      }
      if (p === '/api/staff/menu/add' && method === 'POST') {
        const name = cleanText(b.name, 80);
        if (!name) return send(res, 400, { error: 'Menu item name required.' });
        const price = Number(b.price);
        if (!Number.isFinite(price) || price < 0 || price > 100000) {
          return send(res, 400, { error: 'Price must be between 0 and 100000.' });
        }
        let id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
        if (hotel.menu.find(m => m.id === id)) id = id + '-' + crypto.randomBytes(3).toString('hex');
        const item = {
          id, name, price,
          category: cleanText(b.category || 'Menu', 40) || 'Menu',
          type: b.type === 'non-veg' ? 'non-veg' : 'veg',
          bestseller: !!b.bestseller,
          description: cleanText(b.description, 140),
          prepMins: clampInt(b.prepMins, 1, 120, 10),
          soldOut: false
        };
        hotel.menu.push(item);
        save();
        return send(res, 201, { ok: true, item: { ...item, available: true } });
      }
      if (p === '/api/staff/settings' && method === 'POST') {
        if (b.name !== undefined) {
          const name = cleanText(b.name, 80);
          if (!name) return send(res, 400, { error: 'Hotel name cannot be empty.' });
          hotel.name = name;
        }
        if (b.area !== undefined) hotel.area = cleanText(b.area, 120);
        if (b.tagline !== undefined) hotel.tagline = cleanText(b.tagline, 140);
        if (b.cuisine !== undefined) hotel.cuisine = cleanText(b.cuisine, 60);
        if (b.lunchTimings !== undefined) hotel.lunchTimings = cleanText(b.lunchTimings, 60);
        if (b.openTime !== undefined) {
          if (!validTime(b.openTime)) return send(res, 400, { error: 'openTime must be HH:MM (24-hour).' });
          hotel.openTime = b.openTime;
        }
        if (b.closeTime !== undefined) {
          if (!validTime(b.closeTime)) return send(res, 400, { error: 'closeTime must be HH:MM (24-hour).' });
          hotel.closeTime = b.closeTime;
        }
        if (b.tables !== undefined) {
          const n = Number(b.tables);
          if (!Number.isInteger(n) || n < 1 || n > 500) return send(res, 400, { error: 'tables must be 1 to 500.' });
          hotel.tables = n;
        }
        if (b.avgTableMins !== undefined) {
          const n = Number(b.avgTableMins);
          if (!Number.isInteger(n) || n < 1 || n > 120) return send(res, 400, { error: 'avgTableMins must be 1 to 120.' });
          hotel.avgTableMins = n;
        }
        if (b.eatingMins !== undefined) {
          const n = Number(b.eatingMins);
          if (!Number.isInteger(n) || n < 5 || n > 120) return send(res, 400, { error: 'eatingMins must be 5 to 120.' });
          hotel.eatingMins = n;
        }
        save();
        return send(res, 200, { ok: true, hotel: hotelDetail(hotel) });
      }
      if (p === '/api/staff/reset' && method === 'POST') {
        db.tokens = db.tokens.filter(t => t.hotelId !== hotel.id);
        db.counters[hotel.id] = 1;
        hotel.paused = false;
        hotel.crowdOverride = 'auto';
        save();
        return send(res, 200, { ok: true, counts: countsFor(hotel.id) });
      }
      return send(res, 404, { error: 'Unknown staff endpoint.' });
    }

    if (p.startsWith('/api/')) return send(res, 404, { error: 'Unknown endpoint.' });

    /* -------------------------------------------------- static page */
    if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });
    const rel = p === '/' ? 'index.html' : decodeURIComponent(p.slice(1));
    const filePath = path.resolve(PUBLIC_DIR, rel);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
      res.writeHead(403, SECURITY_HEADERS); return res.end('Forbidden');
    }
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': types[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : data);
    });
  } catch (e) {
    if (!res.headersSent) send(res, e.code || 500, { error: e.code ? e.message : 'Server error. Please try again.' });
    else res.end();
    if (!e.code) console.error('[TokenTable]', e);
  }
});

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function reportCsv(hotel) {
  const head = ['token', 'hotel', 'name', 'mobile', 'party_size', 'source', 'status',
    'checked_in_early', 'items', 'total_inr', 'payment_status', 'payment_method',
    'hold_mins', 'created_at', 'called_at', 'hold_expires_at', 'seated_at', 'finished_at', 'reason'];
  const iso = (ms) => ms ? new Date(ms).toISOString() : '';
  const tokens = db.tokens.filter(t => t.hotelId === hotel.id).sort((a, b) => a.id - b.id);
  const rows = tokens.map(t => [
    t.number, hotel.name, t.name, t.mobile, t.partySize, t.source, t.status,
    t.checkedInEarly ? 'yes' : 'no',
    (t.items || []).map(i => `${i.name} x${i.qty}`).join('; '), t.total,
    t.paymentStatus, t.paymentMethod || '', t.holdMins,
    iso(t.createdAt), iso(t.calledAt), iso(t.holdExpiresAt), iso(t.seatedAt),
    iso(t.finishedAt), t.reason || ''
  ].map(csvCell).join(','));
  const c = countsFor(hotel.id);
  return '\ufeff' + head.join(',') + '\n' + rows.join('\n') +
    `\n\nSummary,hotel=${csvCell(hotel.name)},issued=${c.issued},seated=${c.seated},` +
    `no_shows=${c.noShows},cancelled=${c.cancelled},prebooked_inr=${c.preBookedValue},` +
    `paid_inr=${c.paidValue},guests_seated=${c.guestsSeated},avg_wait_mins=${c.avgWaitMins ?? ''},` +
    `completion_pct=${c.completionPct ?? ''}\n`;
}

server.listen(PORT, HOST, () => {
  console.log(`[TokenTable] ${APP_NAME} v${VERSION} at http://localhost:${PORT}`);
  console.log('[TokenTable] Health: /health   Data file: ' + DATA_FILE);
});

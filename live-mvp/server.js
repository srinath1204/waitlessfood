'use strict';
/**
 * WaitLess — Live One-Hotel MVP (Premium Edition)
 * ------------------------------------------------
 * Dependency-free Node.js server: built-in modules only, no npm install.
 *
 * Run:   node server.js
 * Env:   PORT=3000  HOST=0.0.0.0  STAFF_PIN=change-me  DATA_FILE=./data.json
 *
 * Core product rule (do not break):
 *   The 5-minute hold starts ONLY when a token is called.
 *   Waiting tokens have holdExpiresAt=null, no countdown, no auto-cancel.
 *   Early check-in seats directly on call. Called no-shows auto-cancel.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const VERSION = '2.0.0';
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const STAFF_PIN = String(process.env.STAFF_PIN || '123456');
const DATA_FILE = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'data.json'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const HOLD_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const STARTED_AT = Date.now();

if (!process.env.STAFF_PIN) {
  console.warn('[WaitLess] WARNING: STAFF_PIN is not set. Using local demo PIN 123456. Set STAFF_PIN before any real pilot.');
}

/* ------------------------------------------------------------------ seed */
function seed() {
  return {
    hotel: {
      name: 'Sai Veg Mess',
      area: 'Sample area — change in Staff settings',
      tagline: 'Skip the lunch queue. Take a token, arrive on time.',
      avgTableMins: 12,      // average minutes to free one table/party
      eatingMins: 25,        // typical time to eat once seated
      tables: 12
    },
    bookingPaused: false,
    nextToken: 1,
    menu: [
      { id: 'meals', name: 'South Indian Meals', price: 120, available: true, category: 'Meals', type: 'veg', popular: true, prepMins: 10, description: 'Rice, sambar, poriyal, kootu, curd & appalam' },
      { id: 'biryani', name: 'Chicken Biryani', price: 220, available: true, category: 'Biryani', type: 'non-veg', popular: true, prepMins: 15, description: 'Seeraga samba rice, raita & salna' },
      { id: 'veg-biryani', name: 'Veg Biryani', price: 160, available: true, category: 'Biryani', type: 'veg', popular: false, prepMins: 12, description: 'Garden vegetables, raita & salna' },
      { id: 'dosa', name: 'Masala Dosa', price: 90, available: true, category: 'Tiffin', type: 'veg', popular: true, prepMins: 8, description: 'Crisp dosa, potato masala, chutney & sambar' },
      { id: 'idli', name: 'Idli (3 pc)', price: 60, available: true, category: 'Tiffin', type: 'veg', popular: false, prepMins: 5, description: 'Soft idlis with chutney & sambar' },
      { id: 'fried-rice', name: 'Veg Fried Rice', price: 150, available: true, category: 'Chinese', type: 'veg', popular: false, prepMins: 12, description: 'Wok-tossed rice & crunchy vegetables' },
      { id: 'noodles', name: 'Chicken Noodles', price: 180, available: true, category: 'Chinese', type: 'non-veg', popular: false, prepMins: 12, description: 'Hakka noodles, chicken & spring onion' },
      { id: 'parotta', name: 'Parotta + Salna', price: 110, available: true, category: 'Meals', type: 'veg', popular: true, prepMins: 10, description: 'Flaky parotta with spicy salna' },
      { id: 'juice', name: 'Fresh Lime Juice', price: 50, available: true, category: 'Drinks', type: 'veg', popular: false, prepMins: 3, description: 'Sweet or salted, made fresh' },
      { id: 'filter-coffee', name: 'Filter Coffee', price: 40, available: true, category: 'Drinks', type: 'veg', popular: true, prepMins: 3, description: 'Strong degree coffee, frothy top' }
    ],
    tokens: []
  };
}

/** Fill in fields added in newer versions so old data.json keeps working. */
function migrate(data) {
  const base = seed();
  data.hotel = { ...base.hotel, ...(data.hotel || {}) };
  data.bookingPaused = !!data.bookingPaused;
  data.nextToken = Math.max(1, Number(data.nextToken) || 1);
  const seedById = Object.fromEntries(base.menu.map(m => [m.id, m]));
  data.menu = data.menu.map(m => ({
    category: 'Menu', type: 'veg', popular: false, prepMins: 10, description: '',
    ...(seedById[m.id] || {}), ...m,
    price: Math.max(0, Number(m.price) || 0),
    available: m.available !== false
  }));
  data.tokens = data.tokens.map(t => ({
    items: [], total: 0, source: 'online', checkedIn: false,
    calledAt: null, holdExpiresAt: null, seatedAt: null, finishedAt: null,
    cancelReason: null, ...t
  }));
  return data;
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
    if (!parsed || !Array.isArray(parsed.tokens) || !Array.isArray(parsed.menu)) throw new Error('bad data');
    db = migrate(parsed);
    save();
  } catch (_) {
    db = seed();
    save();
  }
}
load();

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
const active = (t) => t.status === 'waiting' || t.status === 'called';
const avgMins = () => Math.max(1, Math.min(120, Number(db.hotel.avgTableMins) || 12));

/** Auto-cancel ONLY called tokens past their hold. Waiting never expires. */
function sweep() {
  let changed = false;
  for (const t of db.tokens) {
    if (t.status === 'called' && t.holdExpiresAt && now() > t.holdExpiresAt && !t.checkedIn) {
      t.status = 'cancelled';
      t.cancelReason = 'no-show-hold-expired';
      t.finishedAt = now();
      t.holdExpiresAt = null;
      changed = true;
    }
  }
  if (changed) save();
  return changed;
}
setInterval(sweep, 5000).unref();

function partiesAhead(token) {
  if (!active(token)) return 0;
  return db.tokens.filter(t => active(t) && t.id < token.id).length;
}
function kitchenSummary() {
  const byItem = new Map();
  for (const t of db.tokens.filter(active)) {
    for (const i of t.items || []) {
      const row = byItem.get(i.id) || { id: i.id, name: i.name, qty: 0, value: 0, tokens: 0 };
      row.qty += i.qty; row.value += i.price * i.qty; row.tokens += 1;
      byItem.set(i.id, row);
    }
  }
  return [...byItem.values()].sort((a, b) => b.qty - a.qty);
}
function counts() {
  const seated = db.tokens.filter(t => t.status === 'seated');
  const waitSamples = seated.filter(t => t.seatedAt && t.createdAt)
    .map(t => (t.seatedAt - t.createdAt) / 60000);
  const finished = db.tokens.filter(t => t.status === 'seated' || t.status === 'cancelled').length;
  return {
    issued: db.tokens.length,
    waiting: db.tokens.filter(t => t.status === 'waiting').length,
    called: db.tokens.filter(t => t.status === 'called').length,
    seated: seated.length,
    cancelled: db.tokens.filter(t => t.status === 'cancelled').length,
    noShows: db.tokens.filter(t => t.cancelReason === 'no-show-hold-expired' || t.cancelReason === 'no-show').length,
    online: db.tokens.filter(t => t.source !== 'walk-in').length,
    walkIns: db.tokens.filter(t => t.source === 'walk-in').length,
    guestsSeated: seated.reduce((s, t) => s + (t.party || 1), 0),
    preBookedValue: db.tokens.filter(t => t.status !== 'cancelled').reduce((s, t) => s + (t.total || 0), 0),
    avgWaitMins: waitSamples.length ? Math.round(waitSamples.reduce((a, b) => a + b, 0) / waitSamples.length) : null,
    completionRate: finished ? Math.round((seated.length / finished) * 100) : null
  };
}
function publicState() {
  sweep();
  const waiting = db.tokens.filter(t => t.status === 'waiting');
  const called = db.tokens.find(t => t.status === 'called');
  const ahead = waiting.length + (called ? 1 : 0);
  const estWaitMins = ahead * avgMins();
  return {
    version: VERSION,
    serverTime: now(),
    hotel: db.hotel,
    menu: db.menu,
    categories: [...new Set(db.menu.map(m => m.category || 'Menu'))],
    bookingPaused: db.bookingPaused,
    crowd: ahead === 0 ? 'green' : ahead <= 3 ? 'yellow' : 'red',
    crowdScore: Math.min(100, ahead * 18), // for the meter UI
    waitingCount: waiting.length,
    activeParties: ahead,
    nowCalling: called ? called.id : null,
    estWaitMins,
    eatingMins: Math.max(5, Number(db.hotel.eatingMins) || 25),
    turnoverPerHour: Math.max(1, Math.round(60 / avgMins())),
    kitchenItemsPending: kitchenSummary().reduce((s, i) => s + i.qty, 0),
    holdRule: '5-minute hold starts only when your token is called.'
  };
}
function tokenView(t, staff) {
  const ahead = partiesAhead(t);
  const v = {
    id: t.id, name: t.name, party: t.party, status: t.status,
    checkedIn: !!t.checkedIn, items: t.items, total: t.total,
    createdAt: t.createdAt, calledAt: t.calledAt || null,
    seatedAt: t.seatedAt || null, finishedAt: t.finishedAt || null,
    holdExpiresAt: t.holdExpiresAt || null, // null while waiting = hold not started
    cancelReason: t.cancelReason || null,
    partiesAhead: ahead,
    position: active(t) ? ahead + 1 : null,
    etaMins: t.status === 'waiting' ? ahead * avgMins() : 0,
    source: t.source || 'online'
  };
  if (staff) v.mobile = t.mobile;
  return v;
}

/* ---------------------------------------------------------- rate limits */
const buckets = new Map();
function rateLimited(key, limit, windowMs) {
  const t = now();
  const arr = (buckets.get(key) || []).filter(x => t - x < windowMs);
  arr.push(t);
  buckets.set(key, arr);
  if (buckets.size > 5000) buckets.clear(); // crude memory guard
  return arr.length > limit;
}
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();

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
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large.'), { code: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const data = Buffer.concat(chunks).toString('utf8');
      if (!data) return resolve({});
      try {
        const parsed = JSON.parse(data);
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch (_) {
        reject(Object.assign(new Error('Invalid JSON body.'), { code: 400 }));
      }
    });
    req.on('error', reject);
  });
}
const isStaff = (req) => safeEqual(req.headers['x-staff-pin'] || '', STAFF_PIN);

function createToken({ name, mobile, party, items, source }) {
  if (items !== undefined && !Array.isArray(items)) {
    throw Object.assign(new Error('Items must be a list.'), { code: 400 });
  }
  const cleanItems = [];
  let total = 0;
  for (const it of (items || []).slice(0, 50)) {
    const menuItem = db.menu.find(m => m.id === String(it && it.id));
    const qty = Math.max(0, Math.min(20, Math.floor(Number(it && it.qty) || 0)));
    if (!menuItem || qty === 0) continue;
    if (!menuItem.available) throw Object.assign(new Error(menuItem.name + ' is sold out'), { code: 409 });
    const existing = cleanItems.find(i => i.id === menuItem.id);
    if (existing) existing.qty = Math.min(20, existing.qty + qty);
    else cleanItems.push({ id: menuItem.id, name: menuItem.name, price: menuItem.price, qty });
  }
  total = cleanItems.reduce((s, i) => s + i.price * i.qty, 0);
  const secret = crypto.randomBytes(24).toString('hex');
  const token = {
    id: db.nextToken++, name, mobile, party,
    items: cleanItems, total, source: source || 'online',
    status: 'waiting', checkedIn: false,
    createdAt: now(), calledAt: null, holdExpiresAt: null,
    seatedAt: null, finishedAt: null, cancelReason: null,
    secretHash: hash(secret)
  };
  db.tokens.push(token);
  save();
  return { token, secret };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function reportCsv() {
  const head = ['token', 'name', 'mobile', 'party', 'source', 'status', 'checked_in', 'items', 'total_inr', 'created_at', 'called_at', 'seated_at', 'finished_at', 'cancel_reason'];
  const iso = (ms) => ms ? new Date(ms).toISOString() : '';
  const rows = db.tokens.map(t => [
    t.id, t.name, t.mobile, t.party, t.source, t.status, t.checkedIn ? 'yes' : 'no',
    (t.items || []).map(i => `${i.name} x${i.qty}`).join('; '), t.total,
    iso(t.createdAt), iso(t.calledAt), iso(t.seatedAt), iso(t.finishedAt), t.cancelReason || ''
  ].map(csvCell).join(','));
  const c = counts();
  return '\ufeff' + head.join(',') + '\n' + rows.join('\n') +
    `\n\nSummary,issued=${c.issued},seated=${c.seated},no_shows=${c.noShows},prebooked_inr=${c.preBookedValue},avg_wait_mins=${c.avgWaitMins ?? ''}\n`;
}

const server = http.createServer(async (req, res) => {
  try {
    sweep();
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const method = req.method;

    if (p === '/health' && (method === 'GET' || method === 'HEAD')) {
      const body = { ok: true, app: 'waitless-live-one-hotel-mvp', version: VERSION, uptimeSecs: Math.floor((now() - STARTED_AT) / 1000), serverTime: now() };
      if (method === 'HEAD') { res.writeHead(200, SECURITY_HEADERS); return res.end(); }
      return send(res, 200, body);
    }
    if (p === '/favicon.ico') { res.writeHead(204, SECURITY_HEADERS); return res.end(); }

    /* ------------------------------------------------ customer API */
    if (p === '/api/state' && method === 'GET') return send(res, 200, publicState());

    if (p === '/api/tokens' && method === 'POST') {
      if (rateLimited('token:' + clientIp(req), 30, 10 * 60 * 1000)) {
        return send(res, 429, { error: 'Too many token requests. Please wait a few minutes.' });
      }
      const b = await readBody(req);
      if (db.bookingPaused) return send(res, 409, { error: 'Token booking is paused by the hotel right now.' });
      const name = cleanText(b.name, 60);
      const mobile = cleanMobile(b.mobile);
      const party = Math.max(1, Math.min(20, Math.floor(Number(b.party) || 1)));
      if (!name) return send(res, 400, { error: 'Name is required.' });
      if (!/^[6-9]\d{9}$/.test(mobile)) return send(res, 400, { error: 'Enter a valid 10-digit mobile number.' });
      const dup = db.tokens.find(t => active(t) && t.mobile === mobile);
      if (dup) return send(res, 409, { error: 'This mobile already has active token ' + dup.id + '. One active token per mobile.' });
      try {
        const { token, secret } = createToken({ name, mobile, party, items: b.items, source: 'online' });
        return send(res, 201, { token: tokenView(token), secret, state: publicState() });
      } catch (e) { return send(res, e.code || 400, { error: e.message }); }
    }

    const tokenMatch = p.match(/^\/api\/tokens\/(\d+)(?:\/(checkin|cancel))?$/);
    if (tokenMatch) {
      const token = db.tokens.find(t => t.id === Number(tokenMatch[1]));
      if (!token) return send(res, 404, { error: 'Token not found.' });
      const body = method === 'POST' ? await readBody(req) : {};
      const secret = req.headers['x-token-secret'] || url.searchParams.get('secret') || body.secret || '';
      if (!secret || !safeEqual(hash(secret), token.secretHash)) return send(res, 403, { error: 'Invalid token secret.' });
      const action = tokenMatch[2];
      if (!action && method === 'GET') return send(res, 200, { token: tokenView(token), state: publicState() });
      if (action === 'checkin' && method === 'POST') {
        if (token.status === 'waiting') { token.checkedIn = true; save(); }
        else if (token.status === 'called') {
          token.checkedIn = true; token.status = 'seated'; token.seatedAt = now(); token.holdExpiresAt = null; save();
        } else return send(res, 409, { error: 'Token is ' + token.status + '.' });
        return send(res, 200, { token: tokenView(token), state: publicState() });
      }
      if (action === 'cancel' && method === 'POST') {
        if (!active(token)) return send(res, 409, { error: 'Token is already ' + token.status + '.' });
        token.status = 'cancelled'; token.cancelReason = 'customer-cancelled';
        token.finishedAt = now(); token.holdExpiresAt = null; save();
        return send(res, 200, { token: tokenView(token), state: publicState() });
      }
      return send(res, 405, { error: 'Method not allowed.' });
    }

    /* --------------------------------------------------- staff API */
    if (p.startsWith('/api/staff/')) {
      if (!isStaff(req)) {
        if (rateLimited('pin-fail:' + clientIp(req), 12, 5 * 60 * 1000)) {
          return send(res, 429, { error: 'Too many wrong PIN attempts. Wait 5 minutes.' });
        }
        return send(res, 403, { error: 'Wrong staff PIN.' });
      }
      const b = method === 'POST' || method === 'PUT' ? await readBody(req) : {};

      if (p === '/api/staff/login' && method === 'POST') return send(res, 200, { ok: true, version: VERSION });
      if (p === '/api/staff/state' && method === 'GET') {
        return send(res, 200, {
          ...publicState(), counts: counts(), kitchen: kitchenSummary(),
          tokens: db.tokens.map(t => tokenView(t, true))
        });
      }
      if (p === '/api/staff/report.csv' && method === 'GET') {
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="waitless-daily-report.csv"',
          'Cache-Control': 'no-store'
        });
        return res.end(reportCsv());
      }
      if (p === '/api/staff/next' && method === 'POST') {
        const called = db.tokens.find(t => t.status === 'called');
        if (called) return send(res, 409, { error: 'Token ' + called.id + ' is already called. Seat or no-show it first.' });
        const next = db.tokens.find(t => t.status === 'waiting');
        if (!next) return send(res, 409, { error: 'No waiting tokens.' });
        next.calledAt = now();
        if (next.checkedIn) {
          next.status = 'seated'; next.seatedAt = now(); next.holdExpiresAt = null; // early check-in: no countdown
        } else {
          next.status = 'called';
          next.holdExpiresAt = next.calledAt + HOLD_MS; // hold starts now, at call time only
        }
        save();
        return send(res, 200, { token: tokenView(next, true), counts: counts() });
      }
      const staffToken = p.match(/^\/api\/staff\/tokens\/(\d+)\/(seated|noshow|cancel)$/);
      if (staffToken && method === 'POST') {
        const t = db.tokens.find(x => x.id === Number(staffToken[1]));
        if (!t) return send(res, 404, { error: 'Token not found.' });
        const action = staffToken[2];
        if (action === 'seated') {
          if (!active(t)) return send(res, 409, { error: 'Token is already ' + t.status + '.' });
          t.status = 'seated'; t.checkedIn = true; t.seatedAt = now(); t.holdExpiresAt = null;
        }
        if (action === 'noshow' || action === 'cancel') {
          if (!active(t)) return send(res, 409, { error: 'Token is already ' + t.status + '.' });
          t.status = 'cancelled';
          t.cancelReason = action === 'noshow' ? 'no-show' : 'staff-cancelled';
          t.finishedAt = now(); t.holdExpiresAt = null;
        }
        save();
        return send(res, 200, { token: tokenView(t, true), counts: counts() });
      }
      if (p === '/api/staff/walkin' && method === 'POST') {
        const name = cleanText(b.name || 'Walk-in', 60) || 'Walk-in';
        const mobile = cleanMobile(b.mobile);
        const party = Math.max(1, Math.min(20, Math.floor(Number(b.party) || 1)));
        if (mobile && !/^[6-9]\d{9}$/.test(mobile)) return send(res, 400, { error: 'Enter a valid 10-digit mobile number or leave it blank.' });
        if (mobile && db.tokens.find(t => active(t) && t.mobile === mobile)) {
          return send(res, 409, { error: 'This mobile already has an active token.' });
        }
        try {
          const { token } = createToken({ name, mobile, party, items: b.items || [], source: 'walk-in' });
          token.checkedIn = true; save();
          return send(res, 201, { token: tokenView(token, true), counts: counts() });
        } catch (e) { return send(res, e.code || 400, { error: e.message }); }
      }
      if (p === '/api/staff/pause' && method === 'POST') {
        db.bookingPaused = !!b.paused; save();
        return send(res, 200, { bookingPaused: db.bookingPaused });
      }
      if (p === '/api/staff/settings' && method === 'PUT') {
        if (b.hotelName) db.hotel.name = cleanText(b.hotelName, 80);
        if (b.area !== undefined) db.hotel.area = cleanText(b.area, 120);
        if (b.tagline !== undefined) db.hotel.tagline = cleanText(b.tagline, 140);
        if (b.avgTableMins) db.hotel.avgTableMins = Math.max(1, Math.min(120, Number(b.avgTableMins) || 12));
        if (b.eatingMins) db.hotel.eatingMins = Math.max(5, Math.min(120, Number(b.eatingMins) || 25));
        if (b.tables) db.hotel.tables = Math.max(1, Math.min(500, Math.floor(Number(b.tables) || 12)));
        save();
        return send(res, 200, { hotel: db.hotel });
      }
      if (p === '/api/staff/menu' && method === 'POST') {
        const name = cleanText(b.name, 80);
        if (!name) return send(res, 400, { error: 'Menu item name required.' });
        const item = {
          id: 'item-' + crypto.randomBytes(4).toString('hex'),
          name,
          price: Math.max(0, Math.min(100000, Number(b.price) || 0)),
          available: true,
          category: cleanText(b.category || 'Menu', 40) || 'Menu',
          type: b.type === 'non-veg' ? 'non-veg' : 'veg',
          popular: !!b.popular,
          prepMins: Math.max(1, Math.min(120, Number(b.prepMins) || 10)),
          description: cleanText(b.description, 140)
        };
        db.menu.push(item); save();
        return send(res, 201, { item });
      }
      const menuMatch = p.match(/^\/api\/staff\/menu\/([\w-]+)(\/toggle)?$/);
      if (menuMatch) {
        const item = db.menu.find(m => m.id === menuMatch[1]);
        if (!item) return send(res, 404, { error: 'Menu item not found.' });
        if (menuMatch[2] && method === 'POST') { item.available = !item.available; save(); return send(res, 200, { item }); }
        if (method === 'PUT') {
          if (b.name) item.name = cleanText(b.name, 80);
          if (b.price !== undefined) item.price = Math.max(0, Math.min(100000, Number(b.price) || 0));
          if (b.available !== undefined) item.available = !!b.available;
          if (b.category !== undefined) item.category = cleanText(b.category, 40) || 'Menu';
          if (b.type !== undefined) item.type = b.type === 'non-veg' ? 'non-veg' : 'veg';
          if (b.popular !== undefined) item.popular = !!b.popular;
          if (b.prepMins !== undefined) item.prepMins = Math.max(1, Math.min(120, Number(b.prepMins) || 10));
          if (b.description !== undefined) item.description = cleanText(b.description, 140);
          save(); return send(res, 200, { item });
        }
        if (method === 'DELETE') { db.menu = db.menu.filter(m => m.id !== item.id); save(); return send(res, 200, { ok: true }); }
      }
      if (p === '/api/staff/reset-day' && method === 'POST') {
        db.tokens = []; db.nextToken = 1; db.bookingPaused = false; save();
        return send(res, 200, { ok: true, counts: counts() });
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
    if (!e.code) console.error('[WaitLess]', e);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[WaitLess] Premium live one-hotel MVP v${VERSION} at http://localhost:${PORT}`);
  console.log('[WaitLess] Health: /health   Data file: ' + DATA_FILE);
});

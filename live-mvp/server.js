'use strict';
/*
 * WaitLess Live One-Hotel MVP
 * Dependency-free Node.js server (built-in modules only).
 * Run:  node server.js
 * Env:  PORT=3000  STAFF_PIN=change-me  DATA_FILE=./data.json
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const STAFF_PIN = String(process.env.STAFF_PIN || '123456');
const DATA_FILE = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'data.json'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const HOLD_MS = 5 * 60 * 1000; // 5 minutes, starts ONLY when a token is called

if (!process.env.STAFF_PIN) {
  console.warn('[WaitLess] WARNING: STAFF_PIN is not set. Using local demo PIN 123456. Set STAFF_PIN before any real pilot.');
}

function seed() {
  return {
    hotel: { name: 'Sai Veg Mess', area: 'Sample area — change in Staff settings', avgTableMins: 12 },
    bookingPaused: false,
    nextToken: 1,
    menu: [
      { id: 'meals', name: 'South Indian Meals', price: 120, available: true },
      { id: 'biryani', name: 'Chicken Biryani', price: 220, available: true },
      { id: 'dosa', name: 'Masala Dosa', price: 90, available: true },
      { id: 'fried-rice', name: 'Veg Fried Rice', price: 150, available: true },
      { id: 'juice', name: 'Fresh Lime Juice', price: 50, available: true }
    ],
    tokens: []
  };
}

let db;
function load() {
  try {
    db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!db || !Array.isArray(db.tokens) || !Array.isArray(db.menu)) throw new Error('bad data');
  } catch (_) {
    db = seed();
    save();
  }
}
function save() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
load();

const now = () => Date.now();
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function safeEqual(a, b) {
  const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function cleanMobile(m) {
  let d = String(m || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}
const active = (t) => t.status === 'waiting' || t.status === 'called';

// Auto-cancel ONLY called tokens whose 5-minute hold has expired.
// Waiting tokens never expire: their hold has not started.
function sweep() {
  let changed = false;
  for (const t of db.tokens) {
    if (t.status === 'called' && t.holdExpiresAt && now() > t.holdExpiresAt && !t.checkedIn) {
      t.status = 'cancelled';
      t.cancelReason = 'no-show-hold-expired';
      t.finishedAt = now();
      changed = true;
    }
  }
  if (changed) save();
  return changed;
}
setInterval(sweep, 5000).unref();

function counts() {
  return {
    issued: db.tokens.length,
    waiting: db.tokens.filter(t => t.status === 'waiting').length,
    called: db.tokens.filter(t => t.status === 'called').length,
    seated: db.tokens.filter(t => t.status === 'seated').length,
    cancelled: db.tokens.filter(t => t.status === 'cancelled').length,
    noShows: db.tokens.filter(t => t.cancelReason === 'no-show-hold-expired' || t.cancelReason === 'no-show').length,
    preBookedValue: db.tokens.filter(t => t.status !== 'cancelled').reduce((s, t) => s + (t.total || 0), 0)
  };
}
function publicState() {
  sweep();
  const waiting = db.tokens.filter(t => t.status === 'waiting');
  const called = db.tokens.find(t => t.status === 'called');
  const ahead = waiting.length + (called ? 1 : 0);
  const estWaitMins = ahead * Math.max(1, Number(db.hotel.avgTableMins) || 12);
  return {
    hotel: db.hotel,
    menu: db.menu,
    bookingPaused: db.bookingPaused,
    crowd: ahead === 0 ? 'green' : ahead <= 3 ? 'yellow' : 'red',
    waitingCount: waiting.length,
    nowCalling: called ? called.id : null,
    estWaitMins,
    holdRule: '5-minute hold starts only when your token is called.'
  };
}
function partiesAhead(token) {
  if (!active(token)) return 0;
  return db.tokens.filter(t => active(t) && t.id < token.id).length;
}
function tokenView(t, staff) {
  const v = {
    id: t.id, name: t.name, party: t.party, status: t.status,
    checkedIn: !!t.checkedIn, items: t.items, total: t.total,
    createdAt: t.createdAt, calledAt: t.calledAt || null,
    holdExpiresAt: t.holdExpiresAt || null, // null while waiting = hold not started
    cancelReason: t.cancelReason || null,
    partiesAhead: partiesAhead(t), source: t.source || 'online'
  };
  if (staff) v.mobile = t.mobile;
  return v;
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}
const isStaff = (req) => safeEqual(req.headers['x-staff-pin'] || '', STAFF_PIN);

function createToken({ name, mobile, party, items, source }) {
  const cleanItems = [];
  let total = 0;
  for (const it of (items || [])) {
    const menuItem = db.menu.find(m => m.id === it.id);
    const qty = Math.max(0, Math.min(20, Number(it.qty) || 0));
    if (!menuItem || qty === 0) continue;
    if (!menuItem.available) throw Object.assign(new Error(menuItem.name + ' is sold out'), { code: 409 });
    cleanItems.push({ id: menuItem.id, name: menuItem.name, price: menuItem.price, qty });
    total += menuItem.price * qty;
  }
  const secret = crypto.randomBytes(18).toString('hex');
  const token = {
    id: db.nextToken++, name, mobile, party,
    items: cleanItems, total, source: source || 'online',
    status: 'waiting', checkedIn: false,
    createdAt: now(), calledAt: null, holdExpiresAt: null,
    secretHash: hash(secret)
  };
  db.tokens.push(token);
  save();
  return { token, secret };
}

const server = http.createServer(async (req, res) => {
  try {
    sweep();
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const method = req.method;

    // ---- Public / customer API ----
    if (p === '/api/state' && method === 'GET') return send(res, 200, publicState());

    if (p === '/api/tokens' && method === 'POST') {
      const b = await readBody(req);
      if (db.bookingPaused) return send(res, 409, { error: 'Token booking is paused by the hotel right now.' });
      const name = String(b.name || '').trim().slice(0, 60);
      const mobile = cleanMobile(b.mobile);
      const party = Math.max(1, Math.min(20, Number(b.party) || 1));
      if (!name) return send(res, 400, { error: 'Name is required.' });
      if (!/^[6-9]\d{9}$/.test(mobile)) return send(res, 400, { error: 'Enter a valid 10-digit mobile number.' });
      const dup = db.tokens.find(t => active(t) && t.mobile === mobile);
      if (dup) return send(res, 409, { error: 'This mobile already has active token ' + dup.id + '. One active token per mobile.' });
      try {
        const { token, secret } = createToken({ name, mobile, party, items: b.items, source: 'online' });
        return send(res, 201, { token: tokenView(token), secret });
      } catch (e) { return send(res, e.code || 400, { error: e.message }); }
    }

    const tokenMatch = p.match(/^\/api\/tokens\/(\d+)(?:\/(checkin|cancel))?$/);
    if (tokenMatch) {
      const token = db.tokens.find(t => t.id === Number(tokenMatch[1]));
      if (!token) return send(res, 404, { error: 'Token not found.' });
      const body = method === 'POST' ? await readBody(req) : {};
      const secret = req.headers['x-token-secret'] || url.searchParams.get('secret') || body.secret || '';
      if (!safeEqual(hash(secret), token.secretHash)) return send(res, 403, { error: 'Invalid token secret.' });
      const action = tokenMatch[2];
      if (!action && method === 'GET') return send(res, 200, { token: tokenView(token) });
      if (action === 'checkin' && method === 'POST') {
        if (token.status === 'waiting') { token.checkedIn = true; save(); }
        else if (token.status === 'called') {
          token.checkedIn = true; token.status = 'seated'; token.seatedAt = now(); token.holdExpiresAt = null; save();
        } else return send(res, 409, { error: 'Token is ' + token.status + '.' });
        return send(res, 200, { token: tokenView(token) });
      }
      if (action === 'cancel' && method === 'POST') {
        if (!active(token)) return send(res, 409, { error: 'Token is already ' + token.status + '.' });
        token.status = 'cancelled'; token.cancelReason = 'customer-cancelled'; token.finishedAt = now(); save();
        return send(res, 200, { token: tokenView(token) });
      }
    }

    // ---- Staff API ----
    if (p.startsWith('/api/staff/')) {
      if (!isStaff(req)) return send(res, 403, { error: 'Wrong staff PIN.' });
      const b = method === 'POST' || method === 'PUT' ? await readBody(req) : {};

      if (p === '/api/staff/login' && method === 'POST') return send(res, 200, { ok: true });
      if (p === '/api/staff/state' && method === 'GET') {
        return send(res, 200, {
          ...publicState(), counts: counts(),
          tokens: db.tokens.map(t => tokenView(t, true))
        });
      }
      if (p === '/api/staff/next' && method === 'POST') {
        const called = db.tokens.find(t => t.status === 'called');
        if (called) return send(res, 409, { error: 'Token ' + called.id + ' is already called. Seat or no-show it first.' });
        const next = db.tokens.find(t => t.status === 'waiting');
        if (!next) return send(res, 409, { error: 'No waiting tokens.' });
        next.calledAt = now();
        if (next.checkedIn) {
          // Early check-in: seat directly, NO countdown.
          next.status = 'seated'; next.seatedAt = now(); next.holdExpiresAt = null;
        } else {
          next.status = 'called';
          next.holdExpiresAt = next.calledAt + HOLD_MS; // hold starts now, at call time
        }
        save();
        return send(res, 200, { token: tokenView(next, true) });
      }
      const staffToken = p.match(/^\/api\/staff\/tokens\/(\d+)\/(seated|noshow|cancel)$/);
      if (staffToken && method === 'POST') {
        const t = db.tokens.find(x => x.id === Number(staffToken[1]));
        if (!t) return send(res, 404, { error: 'Token not found.' });
        const action = staffToken[2];
        if (action === 'seated') { t.status = 'seated'; t.checkedIn = true; t.seatedAt = now(); t.holdExpiresAt = null; }
        if (action === 'noshow') { t.status = 'cancelled'; t.cancelReason = 'no-show'; t.finishedAt = now(); }
        if (action === 'cancel') { t.status = 'cancelled'; t.cancelReason = 'staff-cancelled'; t.finishedAt = now(); }
        save();
        return send(res, 200, { token: tokenView(t, true) });
      }
      if (p === '/api/staff/walkin' && method === 'POST') {
        const name = String(b.name || 'Walk-in').trim().slice(0, 60) || 'Walk-in';
        const mobile = cleanMobile(b.mobile);
        const party = Math.max(1, Math.min(20, Number(b.party) || 1));
        if (mobile && db.tokens.find(t => active(t) && t.mobile === mobile)) {
          return send(res, 409, { error: 'This mobile already has an active token.' });
        }
        const { token } = createToken({ name, mobile, party, items: [], source: 'walk-in' });
        token.checkedIn = true; save();
        return send(res, 201, { token: tokenView(token, true) });
      }
      if (p === '/api/staff/pause' && method === 'POST') {
        db.bookingPaused = !!b.paused; save();
        return send(res, 200, { bookingPaused: db.bookingPaused });
      }
      if (p === '/api/staff/settings' && method === 'PUT') {
        if (b.hotelName) db.hotel.name = String(b.hotelName).trim().slice(0, 80);
        if (b.area !== undefined) db.hotel.area = String(b.area).trim().slice(0, 120);
        if (b.avgTableMins) db.hotel.avgTableMins = Math.max(1, Math.min(120, Number(b.avgTableMins) || 12));
        save();
        return send(res, 200, { hotel: db.hotel });
      }
      if (p === '/api/staff/menu' && method === 'POST') {
        const name = String(b.name || '').trim().slice(0, 80);
        const price = Math.max(0, Number(b.price) || 0);
        if (!name) return send(res, 400, { error: 'Menu item name required.' });
        const item = { id: 'item-' + crypto.randomBytes(4).toString('hex'), name, price, available: true };
        db.menu.push(item); save();
        return send(res, 201, { item });
      }
      const menuMatch = p.match(/^\/api\/staff\/menu\/([\w-]+)(\/toggle)?$/);
      if (menuMatch) {
        const item = db.menu.find(m => m.id === menuMatch[1]);
        if (!item) return send(res, 404, { error: 'Menu item not found.' });
        if (menuMatch[2] && method === 'POST') { item.available = !item.available; save(); return send(res, 200, { item }); }
        if (method === 'PUT') {
          if (b.name) item.name = String(b.name).trim().slice(0, 80);
          if (b.price !== undefined) item.price = Math.max(0, Number(b.price) || 0);
          if (b.available !== undefined) item.available = !!b.available;
          save(); return send(res, 200, { item });
        }
        if (method === 'DELETE') { db.menu = db.menu.filter(m => m.id !== item.id); save(); return send(res, 200, { ok: true }); }
      }
      if (p === '/api/staff/reset-day' && method === 'POST') {
        db.tokens = []; db.nextToken = 1; save();
        return send(res, 200, { ok: true, counts: counts() });
      }
      return send(res, 404, { error: 'Unknown staff endpoint.' });
    }

    if (p.startsWith('/api/')) return send(res, 404, { error: 'Unknown endpoint.' });

    // ---- Static files ----
    const filePath = p === '/' ? path.join(PUBLIC_DIR, 'index.html') : path.join(PUBLIC_DIR, p);
    if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
      res.writeHead(200, { 'Content-Type': types[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  } catch (e) {
    send(res, 500, { error: 'Server error: ' + e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log('[WaitLess] Live one-hotel MVP running at http://localhost:' + PORT);
  console.log('[WaitLess] Data file: ' + DATA_FILE);
});

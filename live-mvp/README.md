# WaitLess — Live One-Hotel MVP · Premium Edition v2

A premium live lunch-queue system for **one hotel**: customers check the live
crowd, see if lunch fits their break, take a token, pre-book food (pay at
hotel), get alerted when called, and staff run the queue with **Next Table**.

**5-minute rule (core product rule):** the hold/countdown starts **only when
that customer's token is called**. Example: token 9 completes → token 10 is
called → then token 10 gets 5 minutes. While waiting behind others there is
**no countdown and no auto-cancel**. If a called customer does not check in
within 5 minutes, the token auto-cancels. Early check-ins are seated directly
when called, with no countdown.

Dependency-free Node.js — **built-in modules only, no `npm install` needed.**

## What's new in Premium v2

### Customer experience
- Premium deep-green / gold restaurant look, elegant serif + Inter typography,
  live hero dashboard: crowd meter, now calling, parties waiting, estimated
  wait, tables/hour turnover.
- **Lunch-break fit checker** — 45 / 60 / 75 minutes + travel time; shows
  whether travel + wait + eating fits, spare minutes, and leave-now guidance.
- **Menu with search + category tabs**, veg/non-veg badges, ⭐ bestseller
  badges, descriptions, prep time, sold-out styling, quantity steppers and a
  sticky pre-book cart bar with item count + total.
- **Token card** with big token number, Booked → Waiting → Called → Seated
  progress timeline, queue position, parties ahead, ETA, leave guidance,
  check-in/cancel, **browser notification + vibration when called**
  (permission-based, graceful if denied), and share/copy token status.
- **English / Tanglish toggle**, mobile-first layout, accessible focus states,
  reduced-motion support, loading/empty/error states.

### Staff console (PIN-protected)
- KPI dashboard: issued, waiting, called, seated, pre-booked ₹, no-shows,
  average wait, completion rate, guests seated, online vs walk-in, kitchen load.
- Live queue board with status colours, elapsed time, position/ETA, hold
  countdown for the called token, seated/no-show/cancel actions.
- **Kitchen pre-book summary** grouped by item (quantity, tokens, value).
- Walk-in tokens (with optional mobile), pause/resume booking, menu manager
  (sold-out toggles, add item with category/type/bestseller), hotel settings
  (name, area, tagline, mins/table, eating mins, tables), reset day.
- **Daily report CSV export** (tokens + summary) for owner reporting.

### Backend / code quality
- Structured, commented server; input validation/sanitisation; 64 KB JSON body
  limit; security headers + CSP; timing-safe PIN/secret comparison; basic rate
  limiting on token creation and wrong staff-PIN attempts.
- `GET /health` endpoint (version, uptime) for hosting health checks.
- Richer seeded menu (10 items, 5 categories) and backward-compatible
  migration: old `data.json` files gain new fields automatically.
- Atomic JSON persistence retained; graceful JSON errors.

## Files

- `server.js` — dependency-free Node.js server + API
- `public/index.html` — premium customer + staff web app
- `package.json` — start/check scripts
- `data.json` — created automatically on first run (queue/menu/settings)
- `.env.example` — environment variable examples

## Run on Windows

1. Install Node.js LTS from https://nodejs.org (one time).
2. Extract the ZIP, e.g. to `C:\waitless-live-mvp-code`.
3. Open the folder, click the address bar, type `cmd`, press Enter.
4. Set your staff PIN and start:

   ```bat
   set STAFF_PIN=your-own-pin
   node server.js
   ```

5. Open http://localhost:3000 — customer view first; **Hotel Staff** tab asks
   for the PIN. Health check: http://localhost:3000/health

> Without `STAFF_PIN`, the local demo PIN is `123456` and the server prints a
> warning. **Always set your own STAFF_PIN before a real pilot.** Never share
> the staff PIN with customers or commit it to GitHub.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port the server listens on (hosts like Render set this) |
| `HOST` | `0.0.0.0` | Bind address |
| `STAFF_PIN` | `123456` (demo only) | PIN for the staff console |
| `DATA_FILE` | `./data.json` | Queue/menu/settings JSON location |

PowerShell: `$env:STAFF_PIN="your-own-pin"; node server.js`

## Pilot test steps (5 minutes)

1. Start the server, open the page. Check hero crowd meter + fit checker
   (try 45/60/75 and travel time).
2. Search/filter the menu, add items — sticky cart bar shows count + total.
3. Take a token with name + mobile. Token card: big number, timeline,
   **“5-minute hold: not started yet.”** Tap **Notify me when called**.
4. Second token, different mobile (incognito). Same mobile again → rejected
   (one active token per mobile).
5. Staff tab → PIN → KPIs + kitchen summary → **Next Table**. First token is
   called, countdown starts, browser notification fires. Second token still
   shows hold not started.
6. Early check-in on token 2; seat token 1; **Next Table** again — token 2 is
   seated directly, no countdown.
7. Test sold-out toggle, pause/resume, walk-in, settings, **Daily report CSV**,
   and Reset day. Let a called token expire to see auto-cancel.

## Deploying (Render / GitHub)

- Code lives in GitHub repo `srinath1204/waitlessfood`, folder `live-mvp/`.
  Upload `server.js`, `public/index.html`, `README.md`, `package.json`,
  `.env.example`, `.gitignore` there (keep the same paths).
- Render free web service: root directory `live-mvp`, build `npm install`
  (no dependencies), start `node server.js`, env `STAFF_PIN` set in Render.
  Current live site: https://waitless-live-mvp.onrender.com/
- **GitHub Pages alone cannot run `server.js`** — Pages is static only.
- Free Render services sleep after ~15 minutes idle (first load can take
  ~50s) and the local `data.json` can reset on spin-down/redeploy. Fine for a
  pilot demo; use persistent disk/a database before real daily operations.
- Put the public link as a QR at the counter/tables. Staff keep the staff
  console open on a counter phone.

## How data works

- State (hotel, menu, tokens, counts) saves to `data.json` after every change
  (atomic write), so a server restart keeps the queue where the disk persists.
- Customer and staff pages poll every 3 seconds — same live queue everywhere.
- Each token has a private secret in the customer's browser; only that browser
  can check in/cancel it. One active token per mobile number.
- Back up `data.json` / download the CSV before Reset day.

## Limitations (honest list)

- One hotel only — no multi-hotel/Zomato-style listing yet.
- Pay at hotel only — no online payment, UPI advance, refunds, or invoices.
- No OTP — mobile is typed, not verified. One-token-per-mobile + rate limits
  reduce fake tokens but do not fully prevent them.
- No WhatsApp/SMS alerts — browser notifications work only if the customer
  grants permission and keeps the browser able to notify; staff can also call
  out token numbers during the pilot.
- JSON storage suits a single-hotel pilot, not high traffic or multiple
  server instances. Move to a real database before scaling to many hotels.
- Staff PIN is one shared PIN; use HTTPS hosting and a strong PIN online.

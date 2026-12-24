# TokenTable by WaitLess — v3.0.0

**Skip the queue. Save your lunch.**

TokenTable is a premium multi-hotel lunch-queue app: customers log in, compare hotels by live queue and lunch timings, take a token, optionally pre-book food, and check in at the restaurant. Hotel staff use the same app with a PIN to call tokens, update crowd status, manage the menu and see daily reports.

Brand icon: a rounded lunch token/ticket with a bold **T**, gold clock arc and fork/plate cue on an emerald-to-teal gradient with gold accents. The same mark is the web favicon/logo and the Android adaptive icon/splash.

## How it works

### Customer
1. **Register / log in** with name, mobile number and password.
2. **Check hotels** — live waiting parties, now-calling token, estimated wait, crowd level (less / moderate / busy / full), area, cuisine, rating, distance and lunch timings. Search, filter and sort by less crowd, fastest wait, rating or distance.
3. **Select a hotel** — crowd dashboard, lunch-break fit checker (45/60/75 minutes), menu with categories, veg/non-veg and bestseller badges, sold-out items and a pre-book cart.
4. **Generate a token**
   - **Token only — free, no payment.** When staff call your token, you get a **10-minute hold** to reach and check in. If 10 minutes pass, the token is cancelled as no-show and staff call the next token.
   - **Pre-book food — payment required.** Pay in the payment sheet, then when your token is called you get a **30-minute priority hold**. During those 30 minutes staff may call and serve next tokens; your paid token **stays valid**. Check in within 30 minutes and staff seat you on priority. If 30 minutes pass without check-in, the token is cancelled as no-show.
   - The hold countdown starts **only when your token is called** — never while waiting behind others. Early check-in means no countdown; you are seated when your turn comes.
5. **My Token** shows token number, queue position, parties ahead, ETA, hold countdown when called, check-in and cancel.

One active token per customer across all hotels.

### Hotel staff (same app)
Select your hotel, enter the staff PIN, then:
- **Next Table** — seats priority-checked-in customers first, then checked-in customers, then calls the front waiting token (10-minute hold, or 30-minute priority hold for paid pre-bookings).
- Queue board with status colours, hold countdowns, paid-priority badges; seated / no-show / cancel.
- Walk-in tokens, pause/resume booking, crowd override (Auto / Less / Moderate / Busy / Full), menu sold-out toggles and add-item, hotel timings/settings, kitchen summary, KPI dashboard, daily CSV report, reset day.

### Pilot staff PINs
Change before a real pilot (environment variables below):

| Hotel | Area | Pilot PIN |
|---|---|---|
| Sai Veg Mess | T. Nagar | `101010` |
| Annachi Biryani House | Anna Nagar | `202020` |
| Marina Meals | Mylapore | `303030` |
| Kora Food Street | Velachery | `404040` |

`STAFF_PIN` is the **master PIN** valid for every hotel. Per-hotel overrides: `STAFF_PIN_SAI_VEG_MESS`, `STAFF_PIN_ANNACHI_BIRYANI`, `STAFF_PIN_MARINA_MEALS`, `STAFF_PIN_KORA_FOOD_STREET`. If `STAFF_PIN` is not set, master login is disabled (no built-in master default).

## Payment — test mode (important)

Pre-book payment is a **test payment flow**: Test UPI / Test Card, **no real money moves**, **no card/UPI details collected or stored**. It makes the paid 30-minute priority-hold logic fully testable.

For live money, connect a real gateway (e.g. Razorpay/UPI PSP): create orders server-side, verify signature/webhook before marking `paid`, store only gateway IDs, define no-show refund rules. Gateway keys live in environment variables, never in code or APK.

## Why Node.js (not Python)?

- The queue is **real-time and I/O-bound** (many phones polling status); Node's event loop handles many concurrent lightweight requests on a tiny free instance.
- **One language end to end** — same JavaScript skills for server and web app, important for a solo builder with limited hours.
- **Already deployed** on Render from this repo, zero build step, zero dependencies (`node server.js`); updates ship via GitHub push.
- Python (FastAPI/Flask) would work, but adds a second language, dependency management and migration for no gain at this scale.

Android is a premium WebView shell around the live site, so web updates reach Android without a new APK each time.

## Run locally (Windows)

1. Install Node.js LTS from https://nodejs.org (one time).
2. Extract ZIP, open folder, click address bar, type `cmd`, Enter.
3. `set STAFF_PIN=your-own-master-pin` then `node server.js`
4. Open http://localhost:3000 — register, or use **Hotel staff? Login with PIN**.

No `npm install` needed (built-in Node modules only).

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Listen port (Render sets this) |
| `HOST` | `0.0.0.0` | Bind address |
| `STAFF_PIN` | unset = master disabled | Master staff PIN, all hotels |
| `STAFF_PIN_SAI_VEG_MESS` | `101010` | Sai Veg Mess PIN |
| `STAFF_PIN_ANNACHI_BIRYANI` | `202020` | Annachi Biryani PIN |
| `STAFF_PIN_MARINA_MEALS` | `303030` | Marina Meals PIN |
| `STAFF_PIN_KORA_FOOD_STREET` | `404040` | Kora Food Street PIN |
| `DATA_FILE` | `./data.json` | Customers/hotels/tokens JSON |
| `NODE_ENV` | — | Set `production` when deployed |

## Deploy (Render + GitHub)

- Folder `live-mvp/` · Root directory `live-mvp` · Build `npm install` · Start `node server.js`
- Live: https://waitless-live-mvp.onrender.com/ · `/health` reports version `3.0.0`
- GitHub Pages cannot run `server.js`. Free tier sleeps after ~15 min idle (first open up to a minute) and local `data.json` can reset on spin-down/redeploy; use persistent disk/database + strong PINs for a real pilot.
- v2 `data.json` auto-migrates: v2 hotel/menu become Sai Veg Mess, token numbers preserved.

## Security

Scrypt+salt password hashes; random session tokens stored SHA-256-hashed with expiry (customer 7 days, staff 12 hours bound to one hotel); rate limits; timing-safe compares; security headers/CSP; 64 KB body limit; validation; server-side totals; one active token per customer; no card details or secrets in web app/APK.

## Limitations

Test payment only (no real collection/refunds); mobile not OTP-verified; no WhatsApp/SMS/push (browser notification/vibration while open); JSON storage is pilot-scale (move to Postgres/Supabase before many hotels); seed ratings/distances/menus are placeholders; APK is debug-signed sideload, not Play Store.

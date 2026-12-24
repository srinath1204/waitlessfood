# WaitLess — Live One-Hotel MVP (code pack)

A live lunch-queue system for **one hotel**: customers check crowd, take a token,
pre-book food (pay at hotel), and staff call tokens with **Next Table**.

**5-minute rule:** the hold/countdown starts **only when that customer's token is
called**. Example: token 9 completes → token 10 is called → then token 10 gets
5 minutes. While waiting behind others there is no countdown and no auto-cancel.
If a called customer does not check in within 5 minutes, the token auto-cancels.
Customers who check in early are seated directly when called, with no countdown.

This is a separate runnable code pack of the WaitLess Live One-Hotel MVP.
It uses **only built-in Node.js modules** — no `npm install` needed.

## Files

- `server.js` — dependency-free Node.js server + API
- `public/index.html` — customer + staff web page
- `package.json` — start script
- `data.json` — created automatically on first run (queue/menu/settings data)
- `.env.example` — environment variable examples

## Run on Windows

1. Install Node.js LTS from https://nodejs.org (one time).
2. Extract this ZIP, e.g. to `C:\waitless-live-mvp-code`.
3. Open the folder, click the address bar, type `cmd`, press Enter.
4. Set your staff PIN and start:

   ```bat
   set STAFF_PIN=your-own-pin
   node server.js
   ```

5. Open http://localhost:3000 in the browser.
6. Customer view is the first tab. Hotel Staff tab asks for the PIN above.

> If you run `node server.js` without setting `STAFF_PIN`, the local demo PIN is
> `123456` and the server prints a warning. **Always set your own STAFF_PIN
> before a real hotel pilot.** Never share the staff PIN with customers.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `HOST` | `0.0.0.0` | Bind address |
| `STAFF_PIN` | `123456` (demo only) | PIN for the staff view |
| `DATA_FILE` | `./data.json` | Where queue/menu/settings JSON is stored |

PowerShell example:

```powershell
$env:STAFF_PIN="your-own-pin"; node server.js
```

## Pilot test steps (5 minutes)

1. Start the server and open http://localhost:3000.
2. Customer tab: take a token with name + mobile + a pre-book item.
   Token card should say **“5-minute hold: not started yet.”**
3. Take a second token with a different mobile (another browser/incognito).
   Try the same mobile again — it must be rejected (one active token per mobile).
4. Staff tab: enter PIN → **Next Table**. First token is called and its
   5-minute countdown starts. Second token still shows hold not started.
5. On the second token, tap **“I'm here — check in”** (early check-in).
6. Seat/no-show the first token, then **Next Table** again — the early
   checked-in token is seated directly with no countdown.
7. Test sold-out toggle, pause booking, walk-in token, and Reset day.

## Putting it online / GitHub note

- You can upload this code to GitHub as a repository (source backup / sharing code).
- **GitHub Pages alone cannot run `server.js`** — Pages only serves static files,
  so the live shared queue will not work there.
- For real customers you need one of:
  - a Node.js host (any host that runs `node server.js` and keeps `data.json`
    on persistent disk), with `STAFF_PIN` set in its environment settings, or
  - publish/share the Muse Space version and use that link/QR at the counter.
- Put the public link as a QR at the hotel counter/tables. Staff keep the
  staff view open on a counter phone.

## How data works

- All state (hotel settings, menu, tokens, counts) is saved to `data.json`
  after every change, so restarting the server keeps the queue.
- Customer and staff pages poll the server every few seconds, so both see
  the same live queue.
- Each customer token has a private secret stored in their browser; only that
  browser can check in / cancel that token.
- Back up `data.json` before Reset day if you want to keep pilot numbers.

## Limitations (honest list)

- One hotel only — no multi-hotel/Zomato-style listing yet.
- Pay at hotel only — no real online payment, UPI advance, refunds, or invoices.
- No OTP login — mobile number is typed, not verified. One active token per
  mobile reduces fake tokens but does not fully prevent them.
- No WhatsApp/SMS alerts — customers watch the token page; staff can call out
  token numbers during the pilot.
- JSON file storage suits a single-hotel pilot, not high traffic or multiple
  server instances. Move to a real database before scaling to many hotels.
- Staff PIN is a single shared PIN; use HTTPS hosting and a strong PIN online.

# WaitLess

WaitLess is a web demo for restaurant lunch queues.

A working person with a short lunch break can:

- Check which nearby hotel has less crowd
- See whether the full lunch fits a 45, 60, or 75-minute break
- Take a token
- Pre-book food from the available menu
- Choose a demo payment option
- Check in within 5 minutes when the token is called
- Lose the token automatically if they do not arrive within 5 minutes

The demo also includes a hotel-owner guided flow, staff sold-out controls,
kitchen heads-up, ROI calculator, QR standee sample, free 3-day pilot plan,
objection FAQ, and WhatsApp pitch.

## Run locally

Open `index.html` in a browser, or serve the folder with:

```sh
python -m http.server 8080
```

Then visit `http://localhost:8080/`.

## Project structure

- `index.html` - semantic page structure and accessible UI markup
- `styles.css` - themes, layout, and component styles
- `app.js` - application state, queue behavior, rendering, and demo actions

The app uses in-memory demo state only and resets on refresh.

## Security notes

- User-entered names are stripped of control characters and bounded to 24 characters.
- Dynamic user text is HTML-escaped before use in rendered markup.
- The page sets browser CSP and referrer policies; no payment or network data is collected.
- The demo has no authentication, backend, database, real payment integration, or
  persistent storage. Do not enter sensitive personal or payment information.

## Publish with GitHub Pages

1. Create a GitHub repository named `waitless`.
2. Upload `index.html`, `styles.css`, `app.js`, and this `README.md`.
3. Open repository **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Select branch `main` and folder `/ (root)`, then save.
6. GitHub will show the public WaitLess web link after deployment.

## Current status

This is a demo. It does not yet include live multi-user queue sync, real
payments, login, notifications, or a backend database. The QR shown in the
demo is a sample and must be replaced with a real hotel booking link before
printing.

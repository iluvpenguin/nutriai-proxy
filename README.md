# NutriAI proxy

Thin server that holds the **Groq** API key and turns a meal photo into structured
nutrition JSON for the NutriAI app. Implements the contract in
`../NutriAI-Scanner-Slice.md`. The AI engine sits behind one function
(`src/recognizer.ts`), so swapping providers never touches the app.

## Run locally

```bash
cd NutriAI-proxy
npm install
cp .env.example .env        # then edit .env and set GROQ_API_KEY
npm run dev                 # http://localhost:8787, watch mode
```

Get a **free** Groq API key (no credit card) at <https://console.groq.com/keys>.

> Restart `npm run dev` after editing `.env` — it's read once at startup and `tsx
> watch` only reloads on `.ts` changes, not `.env`.

Health check: `curl http://localhost:8787/healthz`

Test a scan with a photo:
```bash
curl.exe -F "image=@C:\path\to\meal.jpg" http://localhost:8787/v1/scan
```

## Point the Android app at it

The emulator reaches your host machine at `10.0.2.2`. The app is already configured:

- `core/network/NetworkModule.kt` → `BASE_URL = "http://10.0.2.2:8787/"`
- `scanner/di/ScannerModule.kt` → `USE_STUB_RECOGNIZER = false`
- A debug `network_security_config.xml` permits cleartext **only** to `10.0.2.2`/`localhost`.

So: `npm run dev` here, run the app on an emulator, scan a meal → real result.
(On a physical device, use your machine's LAN IP instead of `10.0.2.2`.)

## Cost

Groq's vision models are **free under its free-tier limits** (rate-limited per
minute/day; no card required). `npm run compare -- photo.jpg` prints latency, items,
and a *paid-tier* cost estimate for the Llama 4 models — under the free tier those
scans are $0. Set `SCAN_MODEL` in `.env` to switch models (default Llama 4 Scout).

## Deploy

Standard Node/Express app (`npm start` runs it via `tsx`). Host it anywhere that runs
Node 20+ (Render, Railway, Fly, a VM, or a serverless adapter). Set `GROQ_API_KEY`
(and `SCAN_MODEL`) as environment variables on the host — **never commit `.env`**.
Then point the app's `BASE_URL` at the deployed HTTPS URL and remove the cleartext
entry from `network_security_config.xml`.

## Before production
- **Auth + metering**: the `/v1/scan` handler has a `TODO` where you authenticate the
  caller and enforce a per-user scan quota. Without it, anyone with the URL can burn
  your free-tier limits.
- **Don't retain photos** server-side (privacy). This proxy holds the image only in
  memory for the duration of the request.

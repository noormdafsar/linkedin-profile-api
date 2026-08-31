# LinkedIn Profile API

A hosted HTTPS API that takes a LinkedIn profile URL and returns the profile as structured JSON — name, headline, location, about, experience, education, skills, certifications, languages, images and more.

It works by speaking LinkedIn's own internal API (**Voyager**) with a server-side session cookie, the same API the linkedin.com web app calls while a profile page renders.

```bash
curl -s "https://YOUR-DEPLOYMENT/api/v1/profile?url=https://www.linkedin.com/in/williamhgates/" | jq
```

---

## Table of contents

- [Approach: how the reverse engineering works](#approach-how-the-reverse-engineering-works)
- [Web UI](#web-ui)
- [Architecture](#architecture)
- [Setup](#setup)
- [Getting your LinkedIn cookies](#getting-your-linkedin-cookies)
- [Deployment](#deployment)
- [API documentation](#api-documentation)
- [Response schema](#response-schema)
- [Error codes](#error-codes)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Legal and ethical note](#legal-and-ethical-note)

---

## Approach: how the reverse engineering works

### Finding the API

LinkedIn's public Developer API does not expose arbitrary member profiles — it only returns the authenticated user's own basic fields, and only for approved partner apps. So the profile data has to come from the same place the website gets it.

Open a LinkedIn profile with DevTools on the Network tab and the page fires a series of XHRs against `https://www.linkedin.com/voyager/api/…`. That is Voyager: LinkedIn's internal, undocumented, Rest.li-based API. Everything the profile page renders comes through it.

### The authentication model

Voyager has no OAuth and no bearer tokens. It trusts browser cookies plus one anti-CSRF echo:

| Piece | Where it comes from | Role |
|---|---|---|
| `li_at` cookie | Set at login | The actual session. Valid roughly a year. |
| `JSESSIONID` cookie | Set at login, looks like `"ajax:1234567890"` | Session id — and, echoed into a header, the CSRF token. |
| `csrf-token` header | `JSESSIONID` with its surrounding double quotes stripped | Must match the cookie exactly, or you get a hard `403`. |
| `x-restli-protocol-version: 2.0.0` | Constant | Tells Rest.li to parse the v2 query grammar. Omit it and complex queries fail. |
| `Host: www.linkedin.com` | Constant | Browsers set it automatically. Omit it from a server and Voyager returns `400 invalid hostname`. |

So the whole auth story is: paste two cookies into env vars, echo one of them back as a header. That is implemented in [`src/linkedin/client.ts`](src/linkedin/client.ts).

### The response format

The single most important discovery is the `accept` header:

```
accept: application/vnd.linkedin.normalized+json+2.1
```

This selects a **normalised graph** rather than a nested document. The response looks like:

```jsonc
{
  "data": {
    "*profile": "urn:li:fsd_profile:ACoAA…",
    "*profilePositionGroups": "urn:li:collection:abc"      // table of contents
  },
  "included": [                                             // every entity, flattened
    { "$type": "…identity.profile.Profile",   "entityUrn": "urn:li:fsd_profile:ACoAA…", "firstName": "…" },
    { "$type": "…identity.profile.Position",  "entityUrn": "urn:li:fsd_profilePosition:1", "title": "…" },
    { "$type": "…organization.Company",       "entityUrn": "urn:li:fsd_company:99", "name": "…" }
  ]
}
```

Three properties of this format drive the whole design of the parser:

1. **It is a graph, not a tree.** Relationships are string URNs, stored under keys conventionally prefixed with `*`. A `Position` points at its `Company` by URN; you have to resolve it.
2. **`included` is unordered.** The order LinkedIn *renders* lives in the `*`-prefixed URN arrays in `data`. Read `included` directly and you get someone's jobs shuffled. The resolver therefore walks the table of contents first and only falls back to a flat type scan when there is no ToC.
3. **Collections nest.** A ToC key points at a `CollectionResponse` whose `*elements` holds the real URNs — sometimes two levels deep (position **groups** → positions). LinkedIn groups consecutive roles at one employer into a `PositionGroup`, which is exactly why the UI shows "Initech · 4 yrs" with two roles beneath it.

[`src/linkedin/normalized.ts`](src/linkedin/normalized.ts) implements the resolver for all three.

### Which endpoints, and why more than one

No single Voyager endpoint returns everything the profile page shows. This API makes up to two calls and merges them:

| # | Endpoint | Provides | Required? |
|---|---|---|---|
| 1 | `GET /identity/dash/profiles?q=memberIdentity&memberIdentity={id}&decorationId=…FullProfileWithEntities-93` | Identity, about, education, skills, certifications, languages, honors, projects, publications, courses, volunteering | **Yes** |
| 2 | `GET /identity/dash/profilePositionGroups?q=viewee&profileUrn=urn:li:fsd_profile:{urnId}&decorationId=…FullProfilePositionGroup-50` | Experience **in rendered order**, grouped by employer | No |

Only (1) is required; (2) is attempted, and a failure is recorded in `meta.warnings` rather than propagated — so a profile whose ordering cannot be resolved still returns `200` with everything else.

### Endpoints LinkedIn has retired

Verified against a live session in August 2026: the **entire legacy `/identity/profiles/{id}/*` family now answers `410 Gone`**.

| Retired endpoint | What it used to provide |
|---|---|
| `/identity/profiles/{id}/profileView` | The previous generation's monolithic profile document |
| `/identity/profiles/{id}/profileContactInfo` | Email, phone, websites, Twitter, birthday |
| `/identity/profiles/{id}/skillCategory` | Endorsement counts per skill |

They are still defined in `endpoints.ts` and reachable behind `LINKEDIN_TRY_LEGACY_ENDPOINTS`, but **not called by default** — two guaranteed-`410` requests per profile would double the request footprint for no data, on an API whose main operational risk is looking like a scraper.

The practical consequences: **contact details and endorsement counts are currently unavailable**, and the dash endpoint is the only authenticated source, with no second Voyager path if it changes. Skills, certifications and languages are unaffected — they come from (1).

To find replacements, open a profile in a browser with DevTools on **Network → Fetch/XHR**, filter for `voyager`, and copy the calls the page actually makes.

#### About `decorationId`

Dash endpoints are *generic* collections narrowed by a `decorationId` — a server-registered projection ("recipe") that says exactly which fields come back:

```
com.linkedin.voyager.dash.deco.identity.profile.FullProfileWithEntities-93
                                                                       ^^
                                                                    version
```

That trailing number is a version LinkedIn bumps and eventually retires. **This is the single most likely reason this API will one day break.** All decoration IDs live in one place — [`src/linkedin/endpoints.ts`](src/linkedin/endpoints.ts) — so recovering is a one-line change: open a profile in a browser, copy the current `decorationId` out of the Network tab, paste it in.

### Falling back when the session dies

A cookie in a repo's environment will eventually expire, and cloud IPs get challenged. Rather than return a hard error, the service can fall back to fetching the **logged-out** profile page and parsing its `schema.org` JSON-LD block. That yields name, headline, photo, follower count, employers and schools — no skills, no descriptions — and the response is labelled `meta.completeness: "partial"` with an explanatory warning, so a caller can always tell which path answered.

LinkedIn also redacts job titles as literal `********` for anonymous visitors; those are dropped rather than reported verbatim.

### Not getting blocked

- **One serialised queue.** Every outbound LinkedIn call, no matter how many API requests are in flight, goes through a single throttle that guarantees a minimum gap between requests (`LINKEDIN_MIN_REQUEST_INTERVAL_MS`, default 1.5 s). Bursts are what get sessions flagged.
- **A full browser fingerprint.** Plausible `user-agent`, `referer`, `sec-fetch-*`, `x-li-track`, `x-li-page-instance` and `Host` — plus the supporting cookies (`bcookie`, `bscookie`, `lidc`) via `LINKEDIN_EXTRA_COOKIES`. Sending only `li_at` + `JSESSIONID` is the anomaly LinkedIn most reliably punishes, by revoking the session outright.
- **Redirects are not followed, they are read as signals.** Voyager never legitimately redirects a successful call, so every `3xx` means something specific: `/checkpoint/…` is a CAPTCHA, `/uas/login` is an anonymous request, and — the non-obvious one — a `302` back to *the same URL* carrying `Set-Cookie: li_at=delete me` is LinkedIn rejecting and expiring the session token. Each maps to a distinct error code instead of a vague upstream failure. See [Troubleshooting](#troubleshooting).
- **Status `999`** — LinkedIn's bespoke anti-scraping status — is treated as rate limiting, with `Retry-After`.
- **A revoked-session circuit breaker.** Once LinkedIn rejects the cookie, every later call would carry the same dead cookie and fail identically — so calls stop for a cooldown and fall through to the public path. Repeated authentication failures from one address are an abuse signal in their own right.
- **Response caching** (15 min default) so repeated lookups never reach LinkedIn twice.
- **Optional proxy** (`PROXY_URL`) for a residential egress IP.

---

## Web UI

The deployment serves a React front end at `/` alongside the API — same origin, same deploy, one URL to submit.

It is not decoration. The point of the page is to make the thing legible while it runs:

- **Paste a URL, watch it work.** The status line reports elapsed time and what stage the request is at. It does *not* show a percentage bar, because a single HTTP call reports no progress and an invented percentage is a lie the reader can feel when it stalls at 90%.
- **A panel for what the server actually did** — which upstream path answered (`voyager-dash` vs the degraded `public-page`), whether the cache was hit, how long it took, and whether the result is `full` or `partial`.
- **Warnings are shown, not hidden.** Anything LinkedIn refused for this session appears verbatim, with the note that a missing section means "refused", not "empty".
- **Rendered and raw side by side.** A profile card with the images, timeline and skill chips; and the untouched JSON with a copy button. Nothing is added client-side, so the two always agree.
- **Errors explain themselves.** Each `code` is restated in terms of what it means for a visitor, who cannot refresh a server cookie.

Beneath the tester sit the product sections: how the reverse engineering works, the response schema, API docs with copyable snippets, and the limitations.

### Working on it

```bash
npm run dev          # API on :8080
npm run dev:ui       # UI on :5173, proxying /api and /health to :8080
```

The Vite dev server proxies API paths, so the UI's `fetch` calls are same-origin in development exactly as they are in production — there is no base-URL branch to get wrong.

```bash
npm run build        # builds the API, then the UI into ui/dist
```

Express serves `ui/dist` when it exists and falls back to the dependency-free page in `public/`, so a deploy that skips the UI step degrades to plain docs rather than a 404 at the root.

---

## Architecture

```
src/
├── index.ts                  # boot, graceful shutdown
├── app.ts                    # express wiring: helmet, cors, logging, routes
├── config.ts                 # env parsing + validation (fails fast at boot)
├── errors.ts                 # typed error taxonomy -> HTTP status + code
├── openapi.ts                # OpenAPI 3.1 document served at /openapi.json
│
├── linkedin/
│   ├── client.ts             # authenticated Voyager HTTP client, throttle, retries
│   ├── endpoints.ts          # endpoint catalogue + decorationIds + $type map
│   ├── normalized.ts         # the normalized+json graph resolver
│   ├── profileService.ts     # orchestrates the 4 calls, merges, degrades
│   ├── publicProfile.ts      # logged-out JSON-LD fallback parser
│   └── types.ts              # structural types for raw LinkedIn payloads
│
├── mappers/
│   ├── primitives.ts         # dates, images, enums, rich text, pruning
│   └── profile.ts            # LinkedIn entities -> this API's schema
│
├── schema/profile.ts         # the public contract (TypeScript + Zod input)
├── routes/                   # profile + system routes
├── middleware/               # api key, rate limit, error handler
├── cache/memoryCache.ts      # TTL + LRU
├── util/                     # URL parsing, throttle queue, backoff
└── tools/
    ├── selftest.ts           # offline tests — no credentials needed
    └── diagnose.ts           # live check of the configured LinkedIn session

ui/                           # React + Vite front end, built into ui/dist
├── src/
│   ├── App.tsx               # composition, request state, abort handling
│   ├── lib/                  # API client + a copy of the response contract
│   └── components/
│       ├── Hero.tsx          # headline, form, live request status
│       ├── Result.tsx        # transparency panel + rendered/raw toggle
│       ├── ProfileCard.tsx   # the rendered profile
│       ├── JsonViewer.tsx    # highlighted raw JSON
│       ├── Sections.tsx      # how it works, schema, limitations
│       └── ApiDocs.tsx       # endpoints, snippets, error codes
└── vite.config.ts            # dev proxy to the API on :8080
```

The layering is deliberate: **client** knows HTTP and nothing about profiles, **normalized** knows the graph format and nothing about LinkedIn's schema, **mappers** know LinkedIn's schema and nothing about HTTP, and **profileService** is the only place that knows a profile takes several calls.

---

## Setup

Requires Node.js 20+.

```bash
git clone https://github.com/YOUR-USERNAME/linkedin-profile-api.git
cd linkedin-profile-api
npm install

cp .env.example .env
# edit .env and paste your two LinkedIn cookies (see next section)

npm run dev          # hot-reloading dev server on http://localhost:8080
```

Production:

```bash
npm run build
npm start
```

Docker:

```bash
docker build -t linkedin-profile-api .
docker run -p 8080:8080 --env-file .env linkedin-profile-api
```

### Environment variables

Every variable is documented inline in [`.env.example`](.env.example). The ones that matter:

| Variable | Default | Purpose |
|---|---|---|
| `LINKEDIN_LI_AT` | — | **Required.** Your `li_at` session cookie. |
| `LINKEDIN_JSESSIONID` | — | **Required.** Your `JSESSIONID` cookie; also the CSRF token. |
| `PORT` | `8080` | HTTP port. |
| `API_KEY` | *(empty)* | If set, `/api/*` requires `x-api-key`. Comma-separate for multiple keys. Empty = open API. |
| `LINKEDIN_EXTRA_COOKIES` | *(empty)* | **Strongly recommended.** `bcookie`, `bscookie` and `lidc` from the same session. Without them LinkedIn tends to revoke the session mid-use. |
| `PROXY_URL` | *(empty)* | Outbound HTTP proxy (not SOCKS). Leave empty locally — your home IP already matches the browser session. Matters when deployed, since LinkedIn treats cloud IP ranges harshly. |
| `LINKEDIN_MIN_REQUEST_INTERVAL_MS` | `2500` | Minimum gap between outbound LinkedIn calls. |
| `LINKEDIN_MINIMAL_REQUESTS` | `false` | Fetch each profile with one Voyager call instead of two. Turn on if LinkedIn keeps revoking the session; costs guaranteed experience ordering. |
| `LINKEDIN_SESSION_COOLDOWN_MS` | `600000` | How long to stop calling LinkedIn after it rejects the session. Repeated auth failures from one IP are themselves an abuse signal. |
| `LINKEDIN_TRY_LEGACY_ENDPOINTS` | `false` | Call the retired `/identity/profiles/{id}/*` endpoints anyway. They return `410`; only useful for re-testing the retirement. |
| `CACHE_TTL_SECONDS` | `900` | Response cache TTL. `0` disables. |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | `20` / `60000` | Per-IP limit on this API. |
| `ENABLE_PUBLIC_FALLBACK` | `true` | Serve partial data from the public page when the session fails. |
| `ENABLE_RAW_ENDPOINT` | `false` | Expose the unmapped Voyager payload for debugging. |

**Nothing secret is committed.** `.env` is gitignored; the Render blueprint marks all secrets `sync: false` so they are entered in the dashboard.

---

## Getting your LinkedIn cookies

1. Log into <https://www.linkedin.com> in a normal browser window.
2. Open DevTools → **Application** (Chrome) or **Storage** (Firefox) → **Cookies** → `https://www.linkedin.com`.
3. Copy **five** cookies, all in one go from the same session:

   | Cookie | Goes into | Why |
   |---|---|---|
   | `li_at` | `LINKEDIN_LI_AT` | The session token itself. |
   | `JSESSIONID` | `LINKEDIN_JSESSIONID` | Session id; also echoed as the CSRF token. Looks like `"ajax:1234567890123456789"` — quotes optional, the app strips them. |
   | `bcookie` | `LINKEDIN_EXTRA_COOKIES` | Browser id. |
   | `bscookie` | `LINKEDIN_EXTRA_COOKIES` | Secure browser id. |
   | `lidc` | `LINKEDIN_EXTRA_COOKIES` | Datacenter routing hint. |

   ```dotenv
   LINKEDIN_LI_AT=AQEDAT...
   LINKEDIN_JSESSIONID=ajax:1234567890123456789
   LINKEDIN_EXTRA_COOKIES='bcookie="v=2&abc..."; bscookie="v=1&def..."; lidc="b=TGST08:s=T:r=T..."'
   ```

   **Note the single quotes on that last line.** LinkedIn's cookie values contain double quotes of their own, so a double-quoted `.env` value has its outer pair consumed by dotenv — which silently strips the closing `"` off the final cookie and ships a malformed header. That defeats the point of sending these cookies at all, since they exist to make the request byte-identical to a browser's. The loader repairs this and `npm run diagnose` reports the repair, but single quotes avoid it outright.

> **Do not skip the last three.** `li_at` and `JSESSIONID` alone are enough to *authenticate*, but a browser never sends them by themselves. A request carrying only those two is a detectable anomaly, and LinkedIn's response is to **revoke the session** rather than merely refuse the call. The signature is unmistakable: the first request or two succeed, then everything starts coming back as `li_at=delete me`, and you find yourself logged out in the browser too.

4. Verify:

```bash
npm run diagnose
```

This makes live calls to `/voyager/api/me` **and** both profile endpoints, prints the raw status, `Location`, `Set-Cookie` and body for each, and turns LinkedIn's answer into a verdict with numbered next steps. Once it prints `OK`, the running server agrees:

```bash
curl -s http://localhost:8080/health/session | jq
# { "status": "ok", "sessionValid": true, ... }
```

### Keeping the session alive

- **Use a secondary account**, not one you depend on — a revoked session logs that account out everywhere.
- **Copy all five cookies at the same moment.** A `li_at` from one session paired with a `JSESSIONID` from another looks like a hijacked session.
- **Keep the volume low.** The defaults here (1.5 s between calls, 15-minute cache) are deliberately conservative.
- **Mind the IP.** Fetching from a server whose IP is far from where the browser session was created raises the risk of a challenge. `PROXY_URL` exists to put both on the same egress.
- `li_at` nominally lasts about a year, but is invalidated by logging out everywhere, a password change, or LinkedIn deciding the traffic looks automated.

---

## Deployment

### Render (blueprint included)

1. Push this repo to GitHub.
2. Render Dashboard → **New** → **Blueprint** → select the repo. It reads [`render.yaml`](render.yaml).
3. When prompted, paste `LINKEDIN_LI_AT` and `LINKEDIN_JSESSIONID` (and optionally `API_KEY`, `PROXY_URL`).
4. Deploy. You get `https://<name>.onrender.com` with HTTPS terminated for you.
5. Verify: `curl https://<name>.onrender.com/health/session`

> On Render's free tier the instance sleeps after inactivity, so the first request after a pause takes ~30 s to cold-start.

### Fly.io

A [`fly.toml`](fly.toml) is included; Fly lets you pick a region whose egress LinkedIn treats less harshly.

```bash
fly launch --no-deploy
fly secrets set LINKEDIN_LI_AT="…" LINKEDIN_JSESSIONID="…"
fly deploy
```

### Anywhere else

The [`Dockerfile`](Dockerfile) is a standard multi-stage build — non-root user, `tini` for signal handling, a `HEALTHCHECK` — and runs on any container host.

---

## API documentation

Interactive summary at `/`. Machine-readable OpenAPI 3.1 at `/openapi.json`.

### `GET /api/v1/profile`

| Parameter | Type | Required | Description |
|---|---|---|---|
| `url` | string | yes | Any LinkedIn member profile URL. Regional subdomains, tracking query strings and trailing sub-paths are all tolerated. A bare vanity name works too. |
| `username` | string | — | Alias for `url`. |
| `refresh` | boolean | — | Bypass the response cache. |
| `compact` | boolean | — | Omit sections that came back empty. |

```bash
curl -s "https://YOUR-DEPLOYMENT/api/v1/profile?url=https://www.linkedin.com/in/williamhgates/" | jq
```

All of these resolve to the same profile:

```
https://www.linkedin.com/in/williamhgates/
https://in.linkedin.com/in/williamhgates?originalSubdomain=in
www.linkedin.com/in/williamhgates/detail/recent-activity/
williamhgates
```

Response headers: `X-Cache: HIT|MISS`, `X-Profile-Completeness: full|partial`.

### `POST /api/v1/profile`

```bash
curl -s -X POST https://YOUR-DEPLOYMENT/api/v1/profile \
  -H 'content-type: application/json' \
  -d '{"url":"https://www.linkedin.com/in/williamhgates/"}' | jq
```

### `GET /api/v1/profile/raw`

The unmapped Voyager payload. Returns `404` unless `ENABLE_RAW_ENDPOINT=true`. This is the fastest way to diagnose a mapping gap after LinkedIn changes a `decorationId`.

### `GET /health`

Liveness. Never calls LinkedIn — a platform health check must not consume the session's rate budget.

### `GET /health/session`

Readiness. Makes one `/voyager/api/me` call to prove the cookie still works. Returns `503` when it does not, so a monitor can alert you before users notice.

### Authentication

If `API_KEY` is set, send `x-api-key: <key>` (or `Authorization: Bearer <key>`) on `/api/*`. If it is unset the API is open, which is the sensible default for a demo deployment.

---

## Response schema

The schema is designed around two rules:

- **Absent means absent.** A field LinkedIn did not expose to the server's session is *omitted*, never `null`. Callers can distinguish "not visible" from "empty".
- **Array sections always exist**, possibly empty, so client code needs no guards.

```jsonc
{
  "meta": {
    "requestedUrl": "https://www.linkedin.com/in/williamhgates/",
    "publicIdentifier": "williamhgates",
    "canonicalUrl": "https://www.linkedin.com/in/williamhgates/",
    "sources": ["voyager-dash"],          // which strategies contributed
    "cached": false,
    "fetchedAt": "2026-08-30T07:42:33.819Z",
    "durationMs": 1840,
    "warnings": [],                        // anything that could not be loaded, and why
    "completeness": "full"                 // "full" | "partial"
  },

  "profile": {
    "publicIdentifier": "williamhgates",
    "profileUrl": "https://www.linkedin.com/in/williamhgates/",
    "profileUrn": "urn:li:fsd_profile:ACoAAA8BYqEB…",
    "memberId": "ACoAAA8BYqEB…",
    "firstName": "Bill",
    "lastName": "Gates",
    "fullName": "Bill Gates",
    "pronouns": "He/Him",
    "headline": "Chair, Gates Foundation",
    "summary": "…",                        // the About section
    "location": {
      "full": "Seattle, Washington, United States",
      "city": "Seattle", "state": "Washington", "country": "United States"
    },
    "industry": "Philanthropy",
    "photo": {
      "url": "https://media.licdn.com/…/800_800/…",   // largest rendition
      "artifacts": [ { "width": 800, "height": 800, "url": "…" }, … ]
    },
    "backgroundImage": { "url": "…", "artifacts": [ … ] },
    "followerCount": 40605730,
    "connectionCount": 12,
    "openToWork": false,
    "premium": true,
    "influencer": true,
    "supportedLocales": ["en_US"],
    "defaultLocale": "en_US"
  },

  "contact": {                             // only what the session may see
    "emailAddress": "…",
    "phoneNumbers": [ { "number": "…", "type": "Mobile" } ],
    "websites":     [ { "url": "…", "label": "Personal" } ],
    "twitterHandles": ["…"],
    "birthDate": { "month": 10, "day": 28, "text": "Oct" }
  },

  "experience": [
    {
      "title": "Co-chair",
      "company": {
        "name": "Bill & Melinda Gates Foundation",
        "urn": "urn:li:fsd_company:20416",
        "url": "https://www.linkedin.com/company/bill-&-melinda-gates-foundation/",
        "logo": { "url": "…", "artifacts": [ … ] },
        "industry": "Philanthropy",
        "staffCountRange": "1001-5000"
      },
      "employmentType": "Full-time",
      "workplaceType": "Hybrid",
      "location": "Seattle, Washington, United States",
      "description": "…",
      "dates": {
        "start": { "year": 2000, "month": 1, "iso": "2000-01-01", "text": "Jan 2000" },
        "current": true,
        "durationMonths": 320,
        "text": "Jan 2000 - Present · 26 yrs 8 mos"
      },
      "skills": ["Philanthropy", "Public Health"]
    }
  ],

  "education":      [ { "school": "…", "degree": "…", "fieldOfStudy": "…", "grade": "…", "dates": { … } } ],
  "skills":         [ { "name": "TypeScript", "endorsementCount": 34, "insights": [ … ] } ],
  "certifications": [ { "name": "…", "authority": "…", "licenseNumber": "…", "url": "…", "dates": { … } } ],
  "languages":      [ { "name": "Hindi", "proficiency": "Native or bilingual" } ],
  "projects":       [ … ],
  "publications":   [ … ],
  "honors":         [ … ],
  "courses":        [ … ],
  "volunteer":      [ … ]
}
```

### Dates

LinkedIn's own dates are partial — many entries carry only a year. Rather than invent precision, every date is returned in three forms and you pick:

```jsonc
{ "year": 2021, "month": 3, "iso": "2021-03-01", "text": "Mar 2021" }
```

`iso` appears only when the date is complete enough to be unambiguous. Ranges add `current`, `durationMonths` (counted inclusively, the way LinkedIn counts tenure) and a rendered `text`.

### Images

Every image resolves LinkedIn's responsive descriptor into absolute URLs, largest first, with all renditions kept:

```jsonc
{ "url": "https://media.licdn.com/…/800_800/…",
  "artifacts": [ { "width": 800, "height": 800, "url": "…" },
                 { "width": 400, "height": 400, "url": "…" } ] }
```

These URLs are signed and **expire** (typically weeks). Re-fetch or download and re-host if you need them long-term.

---

## Error codes

Every failure returns the same envelope:

```json
{ "error": { "code": "LINKEDIN_AUTH_FAILED", "message": "…", "details": {} } }
```

| Code | HTTP | Meaning | What to do |
|---|---|---|---|
| `INVALID_PROFILE_URL` | 400 | Not a `/in/` member profile URL | Fix the input. Company and school pages are rejected explicitly. |
| `BAD_REQUEST` | 400 | Missing or malformed parameters | Fix the request. |
| `UNAUTHORIZED` | 401 | Missing/invalid `x-api-key` | Send the key. |
| `PROFILE_NOT_FOUND` | 404 | No such profile, or invisible to this session | Check the URL; some profiles are only visible to connections. |
| `RATE_LIMITED` | 429 | This API's per-IP limit | Back off; honour `Retry-After`. |
| `LINKEDIN_RATE_LIMITED` | 429 | LinkedIn throttling the server session (incl. status `999`) | Back off. Raise `LINKEDIN_MIN_REQUEST_INTERVAL_MS`, add a proxy. |
| `LINKEDIN_AUTH_FAILED` | 502 | Session not authenticated — `li_at` invalid, or revoked (`302` + `li_at=delete me`) | Re-copy all five cookies and redeploy. |
| `LINKEDIN_FORBIDDEN` | 502 | Authenticated but refused (`403`) — usually `JSESSIONID` not matching the `li_at` it was paired with | Copy all five cookies together from one tab; both rotate on every login. |
| `LINKEDIN_CHALLENGE` | 502 | CAPTCHA / checkpoint served | Log in from a browser on the same egress IP to clear it. |
| `LINKEDIN_ENDPOINT_RETIRED` | 502 | LinkedIn answered `410 Gone` — the endpoint itself is withdrawn | Replace it in `src/linkedin/endpoints.ts`. |
| `LINKEDIN_NOT_CONFIGURED` | 503 | No cookies set | Set `LINKEDIN_LI_AT` and `LINKEDIN_JSESSIONID`. |
| `LINKEDIN_UNAVAILABLE` | 502 | Unexpected upstream response | Usually transient; retried automatically first. |
| `UPSTREAM_TIMEOUT` | 504 | LinkedIn did not respond in time | Retry. |

---

## Testing

```bash
npm test          # typecheck + offline self-tests
npm run selftest  # just the self-tests
npm run diagnose  # live check of the configured LinkedIn session
```

The self-tests need **no credentials and no network**. They push a synthetic `normalized+json+2.1` payload — structurally faithful to a real Voyager response, with a deliberately shuffled `included` array and a decoy profile for another member — through the same resolver and mappers the live path uses:

```
URL parsing                     7 tests
Dates                           4 tests
Images                          1 test
Voyager graph resolution       12 tests
Public-page fallback            3 tests
```

They cover the things most likely to break silently: picking the right member out of a response containing several, flattening position groups **in rendered order**, decoding workplace-type URNs, inclusive tenure arithmetic, and never emitting `null`.

This split is the point. If LinkedIn changes a `decorationId`, the live calls fail but the self-tests stay green — which tells you immediately that the break is upstream, not in your parsing.

---

## Troubleshooting

Start here:

```bash
npm run diagnose
```

It makes one real call to `/voyager/api/me`, prints the raw status, `Location` and body, and turns LinkedIn's answer into a verdict with concrete next steps. `/health/session` reports the same classification at runtime, including a `code`, `details` and a `hint`.

### How LinkedIn signals each failure

LinkedIn does not return helpful error bodies — it distinguishes failure modes by *status, redirect target and `Set-Cookie`*. These were determined by probing the live endpoint:

| What LinkedIn returns | What it means | Fix |
|---|---|---|
| `200` + JSON | Session is healthy | — |
| `403`, no redirect | No usable cookie arrived | `.env` not loaded, or `LINKEDIN_LI_AT` empty/malformed. Restart after editing `.env`. |
| `302` to the **same URL** + `Set-Cookie: li_at=delete me; Max-Age=0` | The token was **rejected and expired** | Re-copy a fresh `li_at` from a logged-in browser. |
| `302` to `/checkpoint/…` | Session is challenged (CAPTCHA) | Clear it in a browser on the same egress IP, then re-copy `li_at`. |
| `302` to `/uas/login` or `/authwall` | Treated as anonymous | The cookie value is wrong or truncated. |
| `429` or `999` | Throttled | Wait; raise `LINKEDIN_MIN_REQUEST_INTERVAL_MS`; set `PROXY_URL`. |

> The self-redirect is the confusing one: nothing in the status or `Location` says "auth failed", and following it just returns the same `302`. The `li_at=delete me` cookie is the actual signal, so the client checks for it and reports `LINKEDIN_AUTH_FAILED` rather than a vague upstream error.

### diagnose says OK but the server fails

They are separate processes. `.env` is read once at boot, so a server started before you last edited the file is still presenting the old cookies while `npm run diagnose` — a fresh process — reads the new ones. The two then disagree with nothing on screen to explain why.

Compare the fingerprints. `npm run diagnose` prints one; `GET /health/session` returns the same field:

```bash
npm run diagnose | grep fingerprint
curl -s localhost:8080/health/session | jq .sessionFingerprint
```

Different values mean the server is stale — restart it. (`tsx watch` reloads on source changes, not on `.env`.)

### `403` on the very first request

A `403` is not a revoked session — LinkedIn authenticated the request and then refused it. Voyager requires the `csrf-token` header to equal the `JSESSIONID` cookie, and **both are reissued on every login**. Pairing a freshly copied `li_at` with a `JSESSIONID` from an earlier copy fails exactly here, even though neither value looks wrong on its own.

Copy all five cookies from **one** logged-in tab in a single pass, replacing every previous value. `npm run diagnose` prints LinkedIn's response headers on a failure, which is usually where the real reason is — a `403` typically arrives with an empty body.

If it persists after a clean copy, open linkedin.com in a browser: the account may be sitting behind a verification prompt that has to be cleared first.

### The session worked, then died a request later

If `/health/session` passed and the very next profile fetch returned `LINKEDIN_AUTH_FAILED`, the cookie was not expired — LinkedIn **revoked** it. The usual cause is an incomplete cookie set: only `li_at` and `JSESSIONID` were sent, with no `bcookie`/`bscookie`/`lidc`, which no real browser ever does.

Fix: copy all five cookies together and put the last three in `LINKEDIN_EXTRA_COOKIES` (see [Getting your LinkedIn cookies](#getting-your-linkedin-cookies)). `npm run diagnose` warns when they are missing, and the server logs a warning at boot.

Secondary causes: the server's IP is far from where the browser session was created; requests came too fast; or `li_at` and `JSESSIONID` were copied from different sessions.

### `sessionValid: false` with cookies set

Almost always a **truncated `li_at`**. Chrome's cookie grid visually clips long values, and selecting the cell copies the clipped text — click the row and copy from the value panel underneath instead. `npm run diagnose` warns when the value looks too short; a real `li_at` is roughly 150–400 characters.

Other causes, in rough order of likelihood: the cookie came from a session that has since logged out; the account password changed (which invalidates every session); or `li_a` / `liap` was copied instead of `li_at`.

### Works locally, dies on the deployment after a profile or two

This is the most likely problem you will hit, and it is not a bug in the code.

The session cookie was minted in a browser, on a residential IP, in one country. The deployment then presents that same cookie from a datacenter IP, often on another continent, while fetching a series of unrelated people's profiles. To LinkedIn that reads as a stolen session being used by a scraper, and the response is to **revoke the cookie** — which also logs the account out in the browser.

The symptom is exact: the first request or two succeed, then every request returns

```json
{ "error": { "code": "LINKEDIN_AUTH_FAILED",
             "details": "… (302 + \"li_at=delete me\") …" } }
```

What actually helps, strongest first:

1. **A residential proxy** (`PROXY_URL`). The only fix that addresses the cause. It gives the deployment an egress IP of the kind the session was created on. Must be an HTTP proxy — `undici`'s `ProxyAgent` does not speak SOCKS5, and providers usually offer both.
2. **Deploy to the region nearest the browser session.** A cookie minted in India and used from Oregon is a far bigger anomaly than one used from Singapore. `render.yaml` sets `region: singapore` for this reason; change it to match where you are.
3. **Reduce the request footprint.** `LINKEDIN_MINIMAL_REQUESTS=true` fetches each profile in one call rather than two, and a long `CACHE_TTL_SECONDS` (a day is reasonable for a demo) means repeated lookups of the same profile never reach LinkedIn at all.
4. **Widen the spacing.** `LINKEDIN_MIN_REQUEST_INTERVAL_MS=5000` on a hosted deployment. Nothing there is in a hurry.
5. **Run the server at home behind a tunnel** instead of hosting it. `cloudflared tunnel --url http://localhost:8080` gives a public HTTPS URL while requests still leave from the residential IP the session belongs to — the closest possible match, at the cost of the machine needing to stay awake.

When the session is revoked the service does not keep hammering LinkedIn with the dead cookie: a circuit breaker opens for `LINKEDIN_SESSION_COOLDOWN_MS` (default 10 minutes) and requests fall through to the public path immediately. That matters because repeated authentication failures from one address are themselves an abuse signal — left unchecked, a dead session makes life harder for whatever cookie replaces it. `/health/session` reports the breaker under `circuit`, including how long until it retries.

To recover: refresh all five cookies, update them in the dashboard, redeploy. The breaker closes automatically on the first successful call.

### Everything returns `completeness: "partial"`

The authenticated path is failing and the public fallback is answering instead. Check `meta.warnings` for the reason, then run `npm run diagnose`.

### It worked, then some sections went missing

Likely a `decorationId` version bump. Open a profile in a browser, find the `identity/dash/profiles` call in the Network tab, copy the current `decorationId`, and update `DECORATIONS` in `src/linkedin/endpoints.ts`.

Run `npm run selftest` first: if it passes, the parsing is fine and the break is upstream.

---

## Known limitations

**Fundamental to the approach**

1. **Undocumented API.** Voyager is internal and unversioned in any public sense. LinkedIn can rename fields, bump a `decorationId`, or move a section to GraphQL without notice. Recovery is usually a one-line change in `src/linkedin/endpoints.ts`, but it *will* be needed eventually.
2. **You only see what the account sees.** Voyager returns exactly what the logged-in member is allowed to view. Email and phone are typically visible only for 1st-degree connections; some profiles are restricted to their network entirely. This is a data-visibility limit, not a bug — anything missing is listed in `meta.warnings`.
3. **Session lifetime.** `li_at` lasts about a year but dies on logout-everywhere or a password change. `/health/session` exists to catch this before your users do.
4. **Rate limits are real and account-scoped.** LinkedIn tolerates roughly 1–2 profile fetches per minute per session, and hundreds per day at most. Sustained bursts get the *account* restricted, not just the request. The default 1.5 s spacing and 15-minute cache are conservative on purpose. High volume needs multiple accounts and residential proxies — out of scope here.
5. **Datacenter IPs get challenged.** Render/Fly/AWS ranges are well known to LinkedIn and are challenged far more aggressively than residential ones. `PROXY_URL` exists for this.

**Scope choices**

6. **Members only.** `/company/…` and `/school/…` URLs are rejected with a clear message. Company data lives behind a different endpoint family.
7. **Not fetched:** recommendations, posts/activity, connections list, "people also viewed", and interests. All are separate paginated endpoints; each would add another rate-limited round trip for data outside the brief.
8. **Nested pagination is not exhaustively followed.** LinkedIn caps nested collections per response. A member with 90 skills may return the first tranche. Top-level sections are complete for typical profiles.
9. **The whole legacy endpoint family is dead.** `profileView`, `profileContactInfo` and `skillCategory` all return `410 Gone` as of August 2026. So **contact details and endorsement counts are not currently returned**, and the dash endpoint is the only authenticated source — if LinkedIn re-versions that too, the only remaining path is the public-page fallback. Replacements are findable in DevTools; see [Which endpoints](#which-endpoints-and-why-more-than-one).
10. **Locale handling is partial.** `x-li-lang` is sent, but multi-locale profiles nest translations under `multiLocale*` keys that this API does not currently surface — you get the profile's default locale.
11. **In-memory cache.** Fine for one instance; scaling horizontally would want Redis. Swapping it is a single module.
12. **Signed image URLs expire.** Re-fetch or re-host for long-term use.

**Public fallback**

13. **Partial by nature.** When the session fails, the logged-out page gives name, headline, photo, follower count, employers and schools — no skills, certifications, languages or descriptions. LinkedIn also masks job titles as `********` for anonymous visitors; those are dropped rather than reported. Always check `meta.completeness`.

14. **The fallback only exists for some profiles.** LinkedIn serves a real logged-out page — the one carrying the JSON-LD this parser reads — mainly for public figures and members who opted in. Everyone else gets an auth wall. So with a broken session the same deployment answers `200` (partial) for `/in/williamhgates` and `502` for an ordinary member: identical cause, opposite-looking outcomes. The error says so explicitly rather than leaving you to infer it, but the asymmetry is real and only a working session removes it.

---

## Legal and ethical note

This project was built for an engineering challenge that explicitly asked for LinkedIn's APIs to be reverse engineered using one's own credentials.

Automated access is contrary to LinkedIn's User Agreement, and this reads only data the authenticated account can already see in a browser. It is intended for evaluation and learning, not for bulk collection or resale of personal data. If you deploy it, use your own account, keep volumes low, respect the privacy of the people whose profiles you fetch, and stay on the right side of the data-protection law that applies to you.

Credentials never enter the repository: `.env` is gitignored, and the deployment blueprints take secrets from the platform's secret store.

---

## License

MIT

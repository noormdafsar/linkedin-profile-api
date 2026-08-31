/* eslint-disable no-console */
/**
 * Guided diagnosis for a failing LinkedIn session.
 *
 * `/health/session` tells you *that* the session is broken. This tells you
 * *why*, by making the raw `/voyager/api/me` call and reading the exact
 * signals LinkedIn uses to distinguish its failure modes:
 *
 *   302 + `Set-Cookie: li_at=delete me`  -> the token was rejected and revoked
 *   302 -> /checkpoint/...               -> the session is challenged
 *   403                                  -> authenticated but refused; almost
 *                                           always JSESSIONID not matching the
 *                                           li_at it was paired with
 *   200 JSON                             -> healthy
 *
 * Run with `npm run diagnose`.
 */
import { config } from '../config';
import {
  buildCookieHeader,
  buildVoyagerHeaders,
  deletesSessionCookie,
  sameResource,
} from '../linkedin/client';
import { DECORATIONS } from '../linkedin/endpoints';

const ME_URL = 'https://www.linkedin.com/voyager/api/me';

const ok = (msg: string) => console.log(`  ✓ ${msg}`);
const bad = (msg: string) => console.log(`  ✗ ${msg}`);
const warn = (msg: string) => console.log(`  ! ${msg}`);

function heading(title: string) {
  console.log(`\n${title}\n${'-'.repeat(title.length)}`);
}

function verdict(title: string, steps: string[]): never {
  console.log(`\n${'='.repeat(64)}\n${title}\n${'='.repeat(64)}`);
  steps.forEach((step, i) => console.log(`  ${i + 1}. ${step}`));
  console.log('');
  process.exit(title.startsWith('OK') ? 0 : 1);
}

async function main() {
  console.log('\nLinkedIn Profile API — session diagnosis');

  /* ── 1. Local configuration ─────────────────────────────────────────── */

  heading('1. Configuration');

  const { liAt, jsessionid } = config.linkedin;

  if (!liAt) bad('LINKEDIN_LI_AT is empty.');
  if (!jsessionid) bad('LINKEDIN_JSESSIONID is empty.');
  if (!liAt || !jsessionid) {
    verdict('FAIL — cookies are not configured', [
      'Log into https://www.linkedin.com in a browser.',
      'DevTools > Application > Cookies > https://www.linkedin.com.',
      'Copy `li_at` into LINKEDIN_LI_AT in your .env file.',
      'Copy `JSESSIONID` into LINKEDIN_JSESSIONID (quotes optional).',
      'Re-run `npm run diagnose`.',
    ]);
  }

  ok(`LINKEDIN_LI_AT is set (${liAt.length} characters).`);

  // A real li_at is a long opaque token. A short value almost always means a
  // truncated copy-paste, which is the single most common setup mistake.
  if (liAt.length < 100) {
    warn(
      `That is unusually short — a real li_at is typically 150-400 characters. ` +
        'It may have been truncated when copied.'
    );
  }
  if (/\s/.test(liAt)) {
    warn('LINKEDIN_LI_AT contains whitespace, which suggests a copy-paste artefact.');
  }
  if (/^["']|["']$/.test(liAt)) {
    warn('LINKEDIN_LI_AT still has surrounding quotes — remove them.');
  }

  ok(`LINKEDIN_JSESSIONID is set (${jsessionid.length} characters).`);
  if (!/^ajax:\d+$/.test(jsessionid)) {
    warn(`Expected the form "ajax:1234567890123456789", got "${truncate(jsessionid, 40)}".`);
  }

  /*
   * The supporting cookies matter more than their "optional" label suggests.
   * A browser always sends bcookie/bscookie/lidc alongside li_at; a request
   * carrying only li_at and JSESSIONID is a detectable anomaly, and LinkedIn
   * responds to it by *revoking* the session rather than just refusing the
   * call. A session that works for one request and then dies is the signature.
   */
  const extraNames = config.linkedin.extraCookieNames.map((n) => n.toLowerCase());

  // Report what the normaliser had to fix rather than hiding it: a repaired
  // cookie means the .env quoting is wrong and will bite again on the next edit.
  for (const name of config.linkedin.extraCookieRepairs) {
    warn(
      `Repaired an unbalanced quote on "${name}". Wrap LINKEDIN_EXTRA_COOKIES in ` +
        "SINGLE quotes — the cookie values contain double quotes of their own, and dotenv eats the outer pair."
    );
  }
  for (const name of config.linkedin.extraCookieDrops) {
    warn(`Dropped "${name}" because it had no value — check the .env line.`);
  }
  for (const entry of config.linkedin.extraCookieNameless) {
    bad(`"${entry}" is not a LinkedIn cookie name.`);
    console.log(
      '      DevTools shows Name and Value in separate columns; this looks like a value'
    );
    console.log(
      '      copied without its name. Each entry must be written as name=value.'
    );
  }

  if (extraNames.length === 0) {
    warn(
      'LINKEDIN_EXTRA_COOKIES is empty. Sending only li_at + JSESSIONID is the most ' +
        'common reason LinkedIn revokes a working session after a request or two.'
    );
    console.log('      Add bcookie, bscookie and lidc from the same browser session.');
  } else {
    ok(`LINKEDIN_EXTRA_COOKIES carries: ${extraNames.join(', ')}`);
    for (const expected of ['bcookie', 'bscookie', 'lidc']) {
      if (!extraNames.includes(expected)) warn(`Missing "${expected}" — copy it too.`);
    }
  }

  console.log(`  · Session fingerprint: ${config.linkedin.fingerprint}`);
  console.log('      Compare with the running server: GET /health/session.');
  console.log('      Different values mean the server booted before the last .env edit');
  console.log('      and is still using the old cookies — restart it.');
  console.log(`  · Proxy: ${config.proxyUrl ? 'configured' : 'none'}`);
  console.log(`  · Public fallback: ${config.features.publicFallback ? 'on' : 'off'}`);

  /* ── 2. Live call ───────────────────────────────────────────────────── */

  heading('2. Live call to /voyager/api/me');

  let response: Response;
  const startedAt = Date.now();
  try {
    response = await fetch(ME_URL, {
      method: 'GET',
      redirect: 'manual',
      // The SAME headers the server sends. Building a separate set here is
      // what previously let a green diagnosis coexist with a server whose
      // requests got its session revoked.
      headers: buildVoyagerHeaders({
        referer: 'https://www.linkedin.com/feed/',
        cookie: buildCookieHeader(),
      }),
    });
  } catch (err) {
    bad(`The request never completed: ${(err as Error).message}`);
    verdict('FAIL — could not reach LinkedIn', [
      'Check this machine has outbound HTTPS access to www.linkedin.com.',
      'If you set PROXY_URL, verify the proxy is reachable and the credentials are right.',
    ]);
  }

  const location = response.headers.get('location') ?? '';
  const body = await response.text().catch(() => '');

  console.log(`  · status:       ${response.status}`);
  console.log(`  · elapsed:      ${Date.now() - startedAt} ms`);
  console.log(`  · content-type: ${response.headers.get('content-type') ?? '(none)'}`);
  if (location) console.log(`  · location:     ${location}`);
  console.log(`  · body:         ${truncate(body.replace(/\s+/g, ' '), 160) || '(empty)'}`);

  /* ── 3. Verdict ─────────────────────────────────────────────────────── */

  heading('3. Verdict');

  if (response.status === 200) {
    let name = '';
    try {
      const parsed = JSON.parse(body) as { included?: Array<Record<string, unknown>> };
      const profile = parsed.included?.find((e) => typeof e['firstName'] === 'string');
      if (profile) name = `${profile['firstName']} ${profile['lastName'] ?? ''}`.trim();
    } catch {
      /* a 200 with an unparseable body is still a working session */
    }
    ok(`LinkedIn accepted the session${name ? ` — signed in as ${name}` : ''}.`);

    // `/me` succeeding is necessary but not sufficient: it is a lightweight
    // endpoint that can be served when the profile endpoints still refuse.
    // The only check that proves the API works is fetching a real profile.
    await probeProfileEndpoints();

    verdict('OK — the session is healthy', [
      'Start the server and try: /api/v1/profile?url=https://www.linkedin.com/in/williamhgates/',
    ]);
  }

  if (deletesSessionCookie(response)) {
    bad('LinkedIn replied with `Set-Cookie: li_at=delete me` — it rejected and expired the token.');
    verdict('FAIL — the li_at cookie is invalid or was revoked', [
      'Open https://www.linkedin.com in a browser and confirm you are still logged in. If you were logged out, LinkedIn revoked the session — that is what this response means.',
      'DevTools > Application > Cookies > https://www.linkedin.com.',
      'Copy ALL of these, in one go, from the same session: li_at, JSESSIONID, bcookie, bscookie, lidc.',
      'Put li_at in LINKEDIN_LI_AT, JSESSIONID in LINKEDIN_JSESSIONID, and the rest in LINKEDIN_EXTRA_COOKIES as "bcookie=...; bscookie=...; lidc=..." — sending only the first two is what usually gets a session revoked mid-use.',
      'Copy the FULL li_at value: the DevTools grid clips long values, so click the row and copy from the value panel underneath.',
      'Restart and re-run `npm run diagnose`.',
    ]);
  }

  if (/checkpoint|challenge|captcha/i.test(location)) {
    bad(`LinkedIn redirected to a security checkpoint: ${location}`);
    verdict('FAIL — the session is challenged', [
      'Open https://www.linkedin.com in a browser from this same network and clear the challenge.',
      'Copy a fresh li_at afterwards.',
      'If the server runs in the cloud, its IP differs from your browser IP — set PROXY_URL so both share an egress.',
    ]);
  }

  if (/login|uas\/login|authwall/i.test(location)) {
    bad('LinkedIn redirected to the login wall — the request was treated as anonymous.');
    verdict('FAIL — the cookie did not authenticate', [
      'Verify LINKEDIN_LI_AT holds the complete cookie value.',
      'Confirm .env is actually being loaded (the config section above should show a realistic length).',
    ]);
  }

  if (response.status === 403) {
    bad('LinkedIn authenticated the request but refused it (403).');
    verdict('FAIL — refused, most likely a JSESSIONID/li_at mismatch', [
      'Voyager requires the csrf-token header to equal the JSESSIONID cookie. Both are reissued on every login, so a fresh li_at paired with an older JSESSIONID fails here even though neither value looks wrong on its own.',
      'Open ONE logged-in linkedin.com tab and copy all five cookies from it in a single pass: li_at, JSESSIONID, bcookie, bscookie, lidc.',
      'Do not reuse any value from a previous copy — replace all five together.',
      'Restart and re-run `npm run diagnose`.',
      'If it still 403s, open linkedin.com in a browser: the account may be under a verification prompt that has to be cleared first.',
    ]);
  }

  if (response.status === 429 || response.status === 999) {
    bad(`LinkedIn replied ${response.status} — this session is being throttled.`);
    verdict('FAIL — rate limited', [
      'Wait several minutes before retrying.',
      'Raise LINKEDIN_MIN_REQUEST_INTERVAL_MS (2000-5000 is safer).',
      'Set PROXY_URL to move off a datacenter IP.',
    ]);
  }

  if (sameResource(location, ME_URL)) {
    bad('LinkedIn redirected the request back to itself — the session was not accepted.');
    verdict('FAIL — the session was refused', [
      'This is almost always an expired or truncated li_at. Re-copy it from a logged-in browser.',
      'Re-run `npm run diagnose` afterwards.',
    ]);
  }

  bad(`Unrecognised response: ${response.status}${location ? ` -> ${location}` : ''}`);
  verdict('FAIL — unexpected response', [
    'Re-run with LOG_LEVEL=debug for the full request/response trace.',
    'If LinkedIn changed something, the endpoint definitions live in src/linkedin/endpoints.ts.',
  ]);
}

/**
 * Probe the endpoints that actually serve profile data.
 *
 * Reports the raw signals for each rather than a verdict, because when `/me`
 * works and these do not, the interesting question is *how* they differ —
 * status, `Location`, whether `li_at` gets expired, and what content type
 * comes back. Guessing from a collapsed error code is how you fix the wrong
 * thing.
 */
async function probeProfileEndpoints(): Promise<void> {
  heading('4. Profile endpoints');

  const target = 'williamhgates';
  const targets: Array<[string, string]> = [
    [
      'dash profiles',
      `https://www.linkedin.com/voyager/api/identity/dash/profiles?q=memberIdentity&memberIdentity=${target}&decorationId=${DECORATIONS.fullProfileWithEntities}`,
    ],
    [
      'legacy profileView',
      `https://www.linkedin.com/voyager/api/identity/profiles/${target}/profileView`,
    ],
  ];

  for (const [label, url] of targets) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: buildVoyagerHeaders({
          referer: `https://www.linkedin.com/in/${target}/`,
          cookie: buildCookieHeader(),
        }),
      });

      const text = await res.text().catch(() => '');
      const setCookie =
        typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];

      console.log(`\n  ${label}`);
      console.log(`    status:       ${res.status}`);
      console.log(`    content-type: ${res.headers.get('content-type') ?? '(none)'}`);
      const loc = res.headers.get('location');
      if (loc) console.log(`    location:     ${loc}`);
      if (setCookie.length) {
        console.log(`    set-cookie:   ${setCookie.map((c) => c.split(';')[0]).join(' | ')}`);
      }
      console.log(`    li_at expired by response: ${deletesSessionCookie(res) ? 'YES' : 'no'}`);
      console.log(`    self-redirect: ${sameResource(loc ?? '', url) ? 'YES' : 'no'}`);
      console.log(`    body (${text.length} bytes): ${truncate(text.replace(/\s+/g, ' '), 220) || '(empty)'}`);

      if (res.status === 200) {
        try {
          const parsed = JSON.parse(text) as { included?: unknown[] };
          const count = Array.isArray(parsed.included) ? parsed.included.length : 0;
          ok(`   ${label} returned ${count} entities.`);
        } catch {
          bad(`   ${label} returned 200 but the body is not JSON.`);
        }
      } else if (res.status === 410) {
        // Expected: LinkedIn withdrew this endpoint. Not a session problem.
        warn(`   ${label} is retired by LinkedIn (410 Gone) — expected, not a fault.`);
      } else {
        bad(`   ${label} did not return 200.`);
      }
    } catch (err) {
      bad(`  ${label} threw: ${(err as Error).message}`);
    }
  }
}

/**
 * LinkedIn puts its reason in the response headers far more often than in the
 * body — a 403 typically arrives with an empty body, so without these there is
 * nothing to go on.
 */
function dumpHeaders(response: Response, indent = '  '): void {
  const interesting = [...response.headers.entries()].filter(
    ([name]) => !['content-length', 'content-type', 'date', 'connection'].includes(name)
  );
  if (interesting.length === 0) return;
  console.log(`${indent}response headers:`);
  for (const [name, value] of interesting) {
    console.log(`${indent}  ${name}: ${truncate(value, 120)}`);
  }
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

main().catch((err) => {
  console.error('\nDiagnosis crashed:', err);
  process.exit(1);
});

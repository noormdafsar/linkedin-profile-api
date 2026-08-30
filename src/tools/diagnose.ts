/* eslint-disable no-console */
/**
 * Guided diagnosis for a failing LinkedIn session.
 *
 * `/health/session` tells you *that* the session is broken. This tells you
 * *why*, by making the raw `/voyager/api/me` call and reading the exact
 * signals LinkedIn uses to distinguish its failure modes:
 *
 *   403                                  -> no usable cookie reached LinkedIn
 *   302 + `Set-Cookie: li_at=delete me`  -> the token was rejected and expired
 *   302 -> /checkpoint/...               -> the session is challenged
 *   200 JSON                             -> healthy
 *
 * Run with `npm run diagnose`.
 */
import { config } from '../config';
import { deletesSessionCookie, sameResource } from '../linkedin/client';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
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
      headers: {
        accept: 'application/vnd.linkedin.normalized+json+2.1',
        'accept-language': 'en-US,en;q=0.9',
        'csrf-token': jsessionid,
        'x-restli-protocol-version': '2.0.0',
        'x-li-lang': config.linkedin.locale,
        'sec-fetch-dest': 'empty',
        'sec-fetch-mode': 'cors',
        'sec-fetch-site': 'same-origin',
        'user-agent': USER_AGENT,
        host: 'www.linkedin.com',
        referer: 'https://www.linkedin.com/feed/',
        cookie: `li_at=${liAt}; JSESSIONID="${jsessionid}"${
          config.linkedin.extraCookies ? `; ${config.linkedin.extraCookies}` : ''
        }`,
      },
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
    verdict('OK — the session is healthy', [
      'Start the server and try: /api/v1/profile?url=https://www.linkedin.com/in/williamhgates/',
    ]);
  }

  if (deletesSessionCookie(response)) {
    bad('LinkedIn replied with `Set-Cookie: li_at=delete me` — it rejected and expired the token.');
    verdict('FAIL — the li_at cookie is invalid or expired', [
      'Open https://www.linkedin.com in a browser and confirm you are logged in.',
      'DevTools > Application > Cookies > https://www.linkedin.com.',
      'Click the `li_at` row and copy the FULL value — the grid truncates it visually, so copy from the value panel, not the cell.',
      'Replace LINKEDIN_LI_AT in .env, restart, and re-run `npm run diagnose`.',
      'If it still fails, the session was invalidated (logged out everywhere / password change). Log in again to mint a new one.',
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
    bad('LinkedIn replied 403 — no usable session cookie arrived.');
    verdict('FAIL — the cookie did not reach LinkedIn', [
      'Check LINKEDIN_LI_AT is not empty or malformed in .env.',
      'Make sure .env sits in the project root and the process was restarted after editing it.',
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

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

main().catch((err) => {
  console.error('\nDiagnosis crashed:', err);
  process.exit(1);
});

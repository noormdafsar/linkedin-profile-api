/**
 * Cookie-string handling for `LINKEDIN_EXTRA_COOKIES`.
 *
 * LinkedIn's supporting cookies carry *quoted* values — `bcookie="v=2&…"`,
 * `lidc="b=OB47:…"` — which collides with `.env` quoting. Wrap the whole thing
 * in double quotes and dotenv consumes the outer pair, silently dropping the
 * final `"` of the last cookie:
 *
 *   LINKEDIN_EXTRA_COOKIES="bcookie="v=2&a"; lidc="b=OB47"
 *                                                       ^ lost
 *
 * The result is a subtly malformed header, which is the opposite of what these
 * cookies are for: they exist to make the request look exactly like a browser's.
 * Single quotes round-trip correctly, but the double-quoted form is the natural
 * thing to write, so this repairs it rather than shipping a broken header.
 */

export interface NormalizedCookies {
  /** The cleaned `name=value; name=value` string, ready for a Cookie header. */
  value: string;
  /** Cookie names present, in order. */
  names: string[];
  /** Names whose unbalanced quoting was repaired. */
  repaired: string[];
  /** Names dropped for having no value — `bcookie=` is worse than no bcookie. */
  dropped: string[];
  /** Entries that look like a value pasted without its name. See {@link NAMELESS_HINTS}. */
  nameless: string[];
}

/**
 * Cookies LinkedIn actually sets. Anything outside this list is suspicious
 * enough to mention, because the failure it usually indicates is silent.
 */
const KNOWN_LINKEDIN_COOKIES = new Set([
  'li_at',
  'jsessionid',
  'bcookie',
  'bscookie',
  'lidc',
  'li_rm',
  'liap',
  'li_gc',
  'li_mc',
  'lang',
  'timezone',
  'li_theme',
  'li_theme_set',
  'li_sugr',
  'aam_uuid',
  'utag_main',
  'ucroia',
  'g_state',
  'lms_ads',
  'lms_analytics',
  'ln_or',
  'aem_uuid',
]);

/**
 * DevTools shows a cookie's name and value in separate columns, so copying the
 * value alone is easy — and the result is a cookie header carrying a fragment
 * of a name like `v=2&…`. LinkedIn then sees an incoherent cookie set, which
 * is the sort of anomaly it responds to by revoking the session, and nothing
 * in the value itself says which cookie it was meant to be.
 *
 * These prefixes identify the value shapes LinkedIn uses, so the missing name
 * can be named in the warning instead of just flagged.
 */
const NAMELESS_HINTS: Array<[RegExp, string]> = [
  [/^"?v=2&/i, 'bcookie'],
  [/^"?v=1&/i, 'bscookie'],
  [/^"?b=[A-Z0-9]+:s=/i, 'lidc'],
];

export function normalizeCookieString(raw: string): NormalizedCookies {
  const names: string[] = [];
  const repaired: string[] = [];
  const dropped: string[] = [];
  const nameless: string[] = [];
  const parts: string[] = [];

  const { text, strayLeadingQuote } = stripStrayWrapper(raw);
  if (strayLeadingQuote) repaired.push('(leading quote)');

  for (const segment of splitCookies(text)) {
    const trimmed = segment.trim();
    if (!trimmed) continue;

    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;

    // A quote can survive on the name after mangled .env quoting (`"bcookie`).
    const name = trimmed.slice(0, eq).trim().replace(/^["']+|["']+$/g, '');
    let value = trimmed.slice(eq + 1).trim();

    if (!name) continue;

    // An opening quote with no closing one is the dotenv-truncation signature.
    if (value.startsWith('"') && !value.endsWith('"')) {
      value = `${value}"`;
      repaired.push(name);
    } else if (!value.startsWith('"') && value.endsWith('"') && value.length > 1) {
      value = `"${value}`;
      repaired.push(name);
    }

    if (value === '' || value === '""') {
      dropped.push(name);
      continue;
    }

    /*
     * A name LinkedIn never uses is almost always a value pasted without its
     * name — `bcookie="v=2&…"` copied as just `"v=2&…"` leaves `v` as the
     * name and `2&…` as the value. Recovering it automatically would be a
     * guess about the operator's intent on data that authenticates a session,
     * so it is reported instead, naming the cookie it most likely belongs to.
     */
    if (!KNOWN_LINKEDIN_COOKIES.has(name.toLowerCase())) {
      const hint = NAMELESS_HINTS.find(([pattern]) => pattern.test(trimmed))?.[1];
      nameless.push(hint ? `${name} (looks like the value of "${hint}")` : name);
      // Do not forward it. A cookie LinkedIn never sets is precisely the kind
      // of incoherent cookie set it answers by revoking the session, so
      // sending it is worse than dropping it — and the operator is told.
      continue;
    }

    names.push(name);
    parts.push(`${name}=${value}`);
  }

  return { value: parts.join('; '), names, repaired, dropped, nameless };
}

/**
 * Remove a stray opening quote left over from mangled `.env` quoting.
 *
 * `LINKEDIN_EXTRA_COOKIES='"bcookie="v=2&a"; lidc="b=OB47"'` (an outer pair
 * added around an already-broken value) leaves a leading `"` that belongs to
 * nothing. It matters more than it looks: it inverts quote parity, so the
 * splitter below thinks every `;` sits inside a quoted value and never splits,
 * collapsing the whole string into one bogus cookie named `"bcookie`.
 *
 * An odd number of quotes is the reliable tell — a well-formed string always
 * has them in pairs.
 */
function stripStrayWrapper(raw: string): { text: string; strayLeadingQuote: boolean } {
  const text = raw.trim();
  const quoteCount = (text.match(/"/g) ?? []).length;

  if (quoteCount % 2 === 1 && text.startsWith('"')) {
    return { text: text.slice(1), strayLeadingQuote: true };
  }
  return { text, strayLeadingQuote: false };
}

/**
 * Split on `;` — but not on a `;` inside a quoted value. LinkedIn's `lidc`
 * value is full of `:` and `=`, and while it does not currently contain a
 * semicolon, splitting naively would corrupt any cookie that did.
 */
function splitCookies(raw: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;

  for (const char of raw) {
    if (char === '"') {
      inQuotes = !inQuotes;
      current += char;
      continue;
    }
    if (char === ';' && !inQuotes) {
      out.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current) out.push(current);

  return out;
}

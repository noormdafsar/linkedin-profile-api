import { invalidProfileUrl } from '../errors';

/**
 * LinkedIn public profile identifiers ("vanity names") live at
 * `linkedin.com/in/<publicIdentifier>`. They may contain unicode
 * (e.g. `/in/andré-müller-1a2b3c`), so the URL is decoded before validation.
 *
 * Accepted inputs:
 *   https://www.linkedin.com/in/williamhgates/
 *   https://in.linkedin.com/in/williamhgates
 *   linkedin.com/in/williamhgates?originalSubdomain=us
 *   www.linkedin.com/in/williamhgates/detail/recent-activity/
 *   williamhgates                (bare vanity name)
 */

const HOST_RE = /^([a-z0-9-]+\.)*linkedin\.com$/i;
const PUBLIC_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}\-_%.]{1,98}$/u;

export interface ParsedProfileInput {
  /** The vanity slug, URL-decoded. */
  publicIdentifier: string;
  /** Canonical URL we consider the profile's identity. */
  canonicalUrl: string;
  /** Exactly what the caller passed in. */
  input: string;
}

export function parseProfileInput(raw: unknown): ParsedProfileInput {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw invalidProfileUrl('A LinkedIn profile URL is required.');
  }

  const input = raw.trim();
  const publicIdentifier = extractPublicIdentifier(input);

  return {
    publicIdentifier,
    canonicalUrl: `https://www.linkedin.com/in/${encodeURIComponent(publicIdentifier)}/`,
    input,
  };
}

function extractPublicIdentifier(input: string): string {
  // Bare vanity name — no scheme, no slash, no dot-domain.
  if (!input.includes('/') && !/^https?:/i.test(input)) {
    return validate(safeDecode(input), input);
  }

  const withScheme = /^https?:\/\//i.test(input) ? input : `https://${input}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw invalidProfileUrl(`Could not parse "${input}" as a URL.`);
  }

  if (!HOST_RE.test(url.hostname)) {
    throw invalidProfileUrl(
      `Expected a linkedin.com URL, got host "${url.hostname}".`,
      { host: url.hostname }
    );
  }

  const segments = url.pathname.split('/').filter(Boolean);
  const inIndex = segments.findIndex((s) => s.toLowerCase() === 'in');

  if (inIndex === -1) {
    // Give a targeted hint for the common company/school mix-up.
    const first = segments[0]?.toLowerCase();
    if (first === 'company' || first === 'school' || first === 'showcase') {
      throw invalidProfileUrl(
        `"${input}" is a ${first} page, not a member profile. This API only supports /in/ profile URLs.`
      );
    }
    throw invalidProfileUrl(
      `"${input}" is not a LinkedIn member profile URL. Expected the form https://www.linkedin.com/in/<name>.`
    );
  }

  const slug = segments[inIndex + 1];
  if (!slug) {
    throw invalidProfileUrl(`"${input}" has no profile identifier after /in/.`);
  }

  return validate(safeDecode(slug), input);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function validate(publicIdentifier: string, input: string): string {
  if (!PUBLIC_ID_RE.test(publicIdentifier)) {
    throw invalidProfileUrl(
      `"${publicIdentifier}" does not look like a valid LinkedIn profile identifier.`,
      { input }
    );
  }
  return publicIdentifier;
}

/** `urn:li:fsd_profile:ACoAA...` -> `ACoAA...` */
export function urnId(urn: string | undefined | null): string | undefined {
  if (!urn) return undefined;
  const parts = urn.split(':');
  return parts[parts.length - 1] || undefined;
}

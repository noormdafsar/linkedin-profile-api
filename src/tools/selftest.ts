/* eslint-disable no-console */
/**
 * Offline self-test for the parsing layer.
 *
 * The value of this file is that it needs no LinkedIn session: it feeds a
 * synthetic `normalized+json+2.1` payload — shaped exactly like a real Voyager
 * response, including the URN indirection and the deliberately shuffled
 * `included` array — through the same graph resolver and mappers the live path
 * uses, then asserts on the output. If LinkedIn changes something, the live
 * calls break but this stays green, which localises the failure fast.
 *
 * Run with `npm run selftest`.
 */
import assert from 'node:assert/strict';
import { buildDb } from '../linkedin/normalized';
import {
  findProfileEntity,
  mapCertifications,
  mapContactInfo,
  mapEducation,
  mapExperience,
  mapLanguages,
  mapProfile,
  mapSkills,
} from '../mappers/profile';
import { parseProfileInput } from '../util/url';
import { detectPublicFailure, parsePublicProfileHtml } from '../linkedin/publicProfile';
import { deletesSessionCookie, sameResource } from '../linkedin/client';
import { normalizeCookieString } from '../util/cookies';
import { formatDuration, toDateRange, toImage } from '../mappers/primitives';
import type { LiResponse } from '../linkedin/types';

let failures = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${name}`);
    console.error(`       ${(err as Error).message}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

/* ───────────────────────────── URL parsing ─────────────────────────────── */

section('URL parsing');

test('accepts a canonical profile URL', () => {
  const parsed = parseProfileInput('https://www.linkedin.com/in/williamhgates/');
  assert.equal(parsed.publicIdentifier, 'williamhgates');
});

test('accepts regional subdomains and tracking params', () => {
  const parsed = parseProfileInput('https://in.linkedin.com/in/some-dev-123?originalSubdomain=in');
  assert.equal(parsed.publicIdentifier, 'some-dev-123');
});

test('accepts a scheme-less URL and a trailing sub-path', () => {
  const parsed = parseProfileInput('www.linkedin.com/in/jane-doe/detail/recent-activity/');
  assert.equal(parsed.publicIdentifier, 'jane-doe');
});

test('accepts a bare vanity name', () => {
  assert.equal(parseProfileInput('williamhgates').publicIdentifier, 'williamhgates');
});

test('URL-decodes unicode identifiers', () => {
  const parsed = parseProfileInput('https://www.linkedin.com/in/andr%C3%A9-m%C3%BCller-1a2b');
  assert.equal(parsed.publicIdentifier, 'andré-müller-1a2b');
});

test('rejects a company page with a targeted message', () => {
  assert.throws(
    () => parseProfileInput('https://www.linkedin.com/company/microsoft/'),
    /company page/i
  );
});

test('rejects a non-LinkedIn host', () => {
  assert.throws(() => parseProfileInput('https://example.com/in/foo'), /linkedin\.com/i);
});

/* ──────────────────────────── date handling ────────────────────────────── */

section('Dates');

test('derives duration and "Present" for an open-ended range', () => {
  const range = toDateRange({ start: { year: 2021, month: 3 } });
  assert.equal(range.current, true);
  assert.equal(range.start?.text, 'Mar 2021');
  assert.ok(range.text?.includes('Present'));
  assert.ok((range.durationMonths ?? 0) > 12);
});

test('counts a closed range inclusively', () => {
  const range = toDateRange({ start: { year: 2019, month: 1 }, end: { year: 2019, month: 12 } });
  assert.equal(range.current, false);
  assert.equal(range.durationMonths, 12);
});

test('handles a year-only date without inventing a month', () => {
  const range = toDateRange({ start: { year: 2015 }, end: { year: 2018 } });
  assert.equal(range.start?.text, '2015');
  assert.equal(range.start?.month, undefined);
});

test('formats durations the way LinkedIn renders them', () => {
  assert.equal(formatDuration(1), '1 mo');
  assert.equal(formatDuration(12), '1 yr');
  assert.equal(formatDuration(41), '3 yrs 5 mos');
});

/* ───────────────────────────────  images  ──────────────────────────────── */

section('Images');

test('resolves a vector image to absolute URLs, largest first', () => {
  const image = toImage({
    displayImageReference: {
      vectorImage: {
        rootUrl: 'https://media.licdn.com/dms/image/abc/',
        artifacts: [
          { width: 100, height: 100, fileIdentifyingUrlPathSegment: '100_100/x.jpg' },
          { width: 800, height: 800, fileIdentifyingUrlPathSegment: '800_800/x.jpg' },
        ],
      },
    },
  });
  assert.equal(image?.url, 'https://media.licdn.com/dms/image/abc/800_800/x.jpg');
  assert.equal(image?.artifacts.length, 2);
  assert.equal(image?.artifacts[0]?.width, 800);
});

/* ──────────────────────── normalized graph + mappers ───────────────────── */

section('Voyager graph resolution');

/**
 * A miniature but structurally faithful FullProfileWithEntities response.
 * `included` is intentionally out of order and contains a decoy Profile for
 * another member, mirroring what LinkedIn actually returns.
 */
const fixture: LiResponse = {
  data: {
    '*profile': 'urn:li:fsd_profile:ME',
    '*profilePositionGroups': 'urn:li:collection:groups',
    '*profileEducations': 'urn:li:collection:edu',
    '*profileSkills': 'urn:li:collection:skills',
    '*profileCertifications': 'urn:li:collection:certs',
    '*profileLanguages': 'urn:li:collection:langs',
  },
  included: [
    // Decoy: another member's profile, which must never be picked.
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Profile',
      entityUrn: 'urn:li:fsd_profile:OTHER',
      firstName: 'Someone',
      lastName: 'Else',
      publicIdentifier: 'someone-else',
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Skill',
      entityUrn: 'urn:li:fsd_profileSkill:2',
      name: 'Distributed Systems',
      endorsementCount: 12,
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Position',
      entityUrn: 'urn:li:fsd_profilePosition:B',
      title: 'Software Engineer',
      companyName: 'Initech',
      dateRange: { start: { year: 2019, month: 6 }, end: { year: 2021, month: 2 } },
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Position',
      entityUrn: 'urn:li:fsd_profilePosition:A',
      title: 'Staff Engineer',
      companyName: 'Initech',
      locationName: 'Bengaluru, Karnataka, India',
      description: 'Owned the ingestion pipeline.',
      workplaceTypeUrn: 'urn:li:fsd_workplaceType:2',
      dateRange: { start: { year: 2021, month: 3 } },
      '*company': 'urn:li:fsd_company:99',
    },
    {
      $type: 'com.linkedin.voyager.dash.organization.Company',
      entityUrn: 'urn:li:fsd_company:99',
      name: 'Initech',
      universalName: 'initech',
      industryName: 'Software Development',
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Profile',
      entityUrn: 'urn:li:fsd_profile:ME',
      firstName: 'Asha',
      lastName: 'Rao',
      publicIdentifier: 'asha-rao',
      headline: 'Staff Engineer at Initech',
      summary: 'Builds data infrastructure.',
      locationName: 'Bengaluru, Karnataka, India',
      profilePicture: {
        displayImageReference: {
          vectorImage: {
            rootUrl: 'https://media.licdn.com/dms/image/me/',
            artifacts: [{ width: 400, height: 400, fileIdentifyingUrlPathSegment: '400_400/p.jpg' }],
          },
        },
      },
    },
    // Position group -> collection -> positions, the two-level indirection.
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.PositionGroup',
      entityUrn: 'urn:li:fsd_profilePositionGroup:1',
      '*profilePositionInPositionGroup': 'urn:li:collection:posInGroup',
    },
    {
      $type: 'com.linkedin.restli.common.CollectionResponse',
      entityUrn: 'urn:li:collection:posInGroup',
      '*elements': ['urn:li:fsd_profilePosition:A', 'urn:li:fsd_profilePosition:B'],
    },
    {
      $type: 'com.linkedin.restli.common.CollectionResponse',
      entityUrn: 'urn:li:collection:groups',
      '*elements': ['urn:li:fsd_profilePositionGroup:1'],
    },
    {
      $type: 'com.linkedin.restli.common.CollectionResponse',
      entityUrn: 'urn:li:collection:edu',
      '*elements': ['urn:li:fsd_profileEducation:1'],
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Education',
      entityUrn: 'urn:li:fsd_profileEducation:1',
      schoolName: 'IIT Bombay',
      degreeName: 'B.Tech',
      fieldOfStudy: 'Computer Science',
      dateRange: { start: { year: 2011 }, end: { year: 2015 } },
    },
    {
      $type: 'com.linkedin.restli.common.CollectionResponse',
      entityUrn: 'urn:li:collection:skills',
      '*elements': ['urn:li:fsd_profileSkill:1', 'urn:li:fsd_profileSkill:2'],
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Skill',
      entityUrn: 'urn:li:fsd_profileSkill:1',
      name: 'TypeScript',
      endorsementCount: 34,
    },
    {
      $type: 'com.linkedin.restli.common.CollectionResponse',
      entityUrn: 'urn:li:collection:certs',
      '*elements': ['urn:li:fsd_profileCertification:1'],
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.Certification',
      entityUrn: 'urn:li:fsd_profileCertification:1',
      name: 'AWS Certified Solutions Architect',
      authority: 'Amazon Web Services',
      url: 'https://aws.amazon.com/verification/ABC',
      dateRange: { start: { year: 2022, month: 8 } },
    },
    {
      $type: 'com.linkedin.restli.common.CollectionResponse',
      entityUrn: 'urn:li:collection:langs',
      '*elements': ['urn:li:fsd_profileLanguage:1'],
    },
    {
      $type: 'com.linkedin.voyager.dash.identity.profile.ProfileLanguage',
      entityUrn: 'urn:li:fsd_profileLanguage:1',
      name: 'Hindi',
      proficiency: 'NATIVE_OR_BILINGUAL',
    },
  ],
};

const db = buildDb(fixture);

test('picks the requested member, not the decoy profile', () => {
  const entity = findProfileEntity(db, 'asha-rao');
  assert.equal(entity?.['firstName'], 'Asha');
});

test('maps identity, headline, about, location and photo', () => {
  const profile = mapProfile(db, findProfileEntity(db, 'asha-rao'), 'asha-rao');
  assert.equal(profile.fullName, 'Asha Rao');
  assert.equal(profile.headline, 'Staff Engineer at Initech');
  assert.equal(profile.summary, 'Builds data infrastructure.');
  assert.equal(profile.location?.full, 'Bengaluru, Karnataka, India');
  assert.equal(profile.memberId, 'ME');
  assert.ok(profile.photo?.url.endsWith('400_400/p.jpg'));
  assert.equal(profile.profileUrl, 'https://www.linkedin.com/in/asha-rao/');
});

test('flattens position groups in rendered order', () => {
  const experience = mapExperience(db);
  assert.equal(experience.length, 2);
  assert.equal(experience[0]?.title, 'Staff Engineer');
  assert.equal(experience[1]?.title, 'Software Engineer');
});

test('resolves the linked company entity and its page URL', () => {
  const [current] = mapExperience(db);
  assert.equal(current?.company?.name, 'Initech');
  assert.equal(current?.company?.url, 'https://www.linkedin.com/company/initech/');
  assert.equal(current?.company?.industry, 'Software Development');
});

test('decodes the workplace-type URN', () => {
  assert.equal(mapExperience(db)[0]?.workplaceType, 'Remote');
});

test('marks the open-ended role as current and the closed one as not', () => {
  const experience = mapExperience(db);
  assert.equal(experience[0]?.dates.current, true);
  assert.equal(experience[1]?.dates.current, false);
});

test('maps education', () => {
  const [edu] = mapEducation(db);
  assert.equal(edu?.school, 'IIT Bombay');
  assert.equal(edu?.degree, 'B.Tech');
  assert.equal(edu?.fieldOfStudy, 'Computer Science');
  assert.equal(edu?.dates.start?.year, 2011);
});

test('maps skills in ToC order with endorsement counts', () => {
  const skills = mapSkills(db);
  assert.equal(skills.length, 2);
  assert.equal(skills[0]?.name, 'TypeScript');
  assert.equal(skills[0]?.endorsementCount, 34);
});

test('maps certifications', () => {
  const [cert] = mapCertifications(db);
  assert.equal(cert?.name, 'AWS Certified Solutions Architect');
  assert.equal(cert?.authority, 'Amazon Web Services');
  assert.equal(cert?.dates.start?.text, 'Aug 2022');
});

test('humanises the language proficiency enum', () => {
  const [language] = mapLanguages(db);
  assert.equal(language?.name, 'Hindi');
  assert.equal(language?.proficiency, 'Native or bilingual');
});

test('reads contact info off the response root', () => {
  const contactDb = buildDb({
    data: {
      emailAddress: 'asha@example.com',
      websites: [{ url: 'https://asha.dev', type: { 'com.linkedin.voyager.identity.profile.StandardWebsite': { category: 'PERSONAL' } } }],
      twitterHandles: [{ name: 'asharao' }],
      phoneNumbers: [{ number: '+91-99999-99999', type: 'MOBILE' }],
    },
    included: [],
  });
  const contact = mapContactInfo(contactDb);
  assert.equal(contact?.emailAddress, 'asha@example.com');
  assert.equal(contact?.websites[0]?.url, 'https://asha.dev');
  assert.equal(contact?.websites[0]?.label, 'Personal');
  assert.equal(contact?.twitterHandles[0], 'asharao');
  assert.equal(contact?.phoneNumbers[0]?.type, 'Mobile');
});

test('omits absent fields entirely rather than emitting null', () => {
  const profile = mapProfile(db, findProfileEntity(db, 'asha-rao'), 'asha-rao');
  const json = JSON.stringify(profile);
  assert.ok(!json.includes('null'), 'profile JSON should contain no nulls');
  assert.ok(!('openToWork' in profile), 'unknown booleans should be omitted');
});

/* ────────────────────────── cookie normalisation ───────────────────────── */

section('Cookie normalisation');

test('repairs the closing quote dotenv strips from the last cookie', () => {
  // Exactly what a double-quoted LINKEDIN_EXTRA_COOKIES line leaves behind.
  const result = normalizeCookieString('bcookie="v=2&abc"; lidc="b=OB47:sig=xyz');
  assert.equal(result.value, 'bcookie="v=2&abc"; lidc="b=OB47:sig=xyz"');
  assert.deepEqual(result.repaired, ['lidc']);
});

test('leaves a correctly quoted string untouched', () => {
  const raw = 'bcookie="v=2&abc"; bscookie="v=1&def"; lidc="b=OB47"';
  const result = normalizeCookieString(raw);
  assert.equal(result.value, raw);
  assert.deepEqual(result.repaired, []);
  assert.deepEqual(result.names, ['bcookie', 'bscookie', 'lidc']);
});

test('drops valueless cookies rather than sending "bcookie="', () => {
  const result = normalizeCookieString('bcookie=; lidc="b=OB47"');
  assert.equal(result.value, 'lidc="b=OB47"');
  assert.deepEqual(result.dropped, ['bcookie']);
});

test('recovers from a stray leading quote left by nested .env quoting', () => {
  // The exact shape produced by wrapping an already-broken value in quotes:
  // the odd quote count makes every ';' look like it sits inside a value.
  const result = normalizeCookieString('"bcookie="v=2&abc"; bscookie="v=1&def"; lidc="b=OB47"');
  assert.deepEqual(result.names, ['bcookie', 'bscookie', 'lidc']);
  assert.equal(result.value, 'bcookie="v=2&abc"; bscookie="v=1&def"; lidc="b=OB47"');
  assert.ok(result.repaired.length > 0, 'the repair should be reported, not silent');
});

test('strips a quote that survived onto a cookie name', () => {
  const result = normalizeCookieString('"bcookie=abc; lidc=def');
  assert.deepEqual(result.names, ['bcookie', 'lidc']);
});

test('flags a value pasted without its cookie name', () => {
  // Exactly the DevTools mistake: bcookie's value copied without "bcookie=".
  const result = normalizeCookieString('"v=2&abc"; bscookie="v=1&def"; lidc="b=OB47:s=O"');
  assert.equal(result.nameless.length, 1);
  assert.match(result.nameless[0] ?? '', /bcookie/, 'should name the cookie it belongs to');
  // And must not forward it: an unknown cookie is the incoherence LinkedIn
  // punishes, so dropping it is safer than passing it through.
  assert.equal(result.value, 'bscookie="v=1&def"; lidc="b=OB47:s=O"');
  assert.deepEqual(result.names, ['bscookie', 'lidc']);
});

test('drops an orphan fragment left beside the correctly named cookie', () => {
  // Adding "bcookie=" in front without deleting the old fragment leaves both.
  const result = normalizeCookieString('"v=2&abc"; bcookie="v=2&abc"; lidc="b=OB47"');
  assert.deepEqual(result.names, ['bcookie', 'lidc']);
  assert.ok(!result.value.startsWith('v='), 'the orphan must not reach LinkedIn');
});

test('does not flag a correctly named cookie set', () => {
  const result = normalizeCookieString('bcookie="v=2&abc"; bscookie="v=1&def"; lidc="b=OB47"');
  assert.deepEqual(result.nameless, []);
});

test('does not split on a semicolon inside a quoted value', () => {
  // Real cookie names, since unknown ones are now dropped rather than passed
  // through — the split behaviour is what is under test here, not the filter.
  const result = normalizeCookieString('lidc="x;y"; bcookie="z"');
  assert.deepEqual(result.names, ['lidc', 'bcookie']);
  assert.equal(result.value, 'lidc="x;y"; bcookie="z"');
});

test('tolerates an empty configuration', () => {
  const result = normalizeCookieString('');
  assert.equal(result.value, '');
  assert.deepEqual(result.names, []);
});

/* ────────────────────── LinkedIn failure-mode signals ──────────────────── */

section('Session failure signals');

const withCookies = (cookies: string[]) =>
  new Response(null, { status: 302, headers: cookies.map((c) => ['set-cookie', c] as [string, string]) });

test('detects the li_at expiry LinkedIn sends when it rejects a session', () => {
  const response = withCookies([
    'li_at=delete me; Version=1; Path=/; Domain=.www.linkedin.com; Expires=Thu, 01-Jan-1970 00:00:00 GMT; Max-Age=0; Secure',
  ]);
  assert.equal(deletesSessionCookie(response), true);
});

test('does not mistake a normal cookie refresh for an expiry', () => {
  const response = withCookies(['lidc="b=TGST08:s=T"; Path=/', 'bcookie="v=2&abc"; Path=/']);
  assert.equal(deletesSessionCookie(response), false);
});

test('recognises a redirect back to the same resource', () => {
  const me = 'https://www.linkedin.com/voyager/api/me';
  assert.equal(sameResource(me, me), true);
  assert.equal(sameResource('/voyager/api/me', me), true, 'relative Location must resolve');
  assert.equal(sameResource('https://www.linkedin.com/checkpoint/lg/login', me), false);
  assert.equal(sameResource('', me), false);
});

/* ─────────────────────── public-page fallback parser ───────────────────── */

section('Public-page fallback');

test('extracts a Person node out of an @graph JSON-LD block', () => {
  const html = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'http://schema.org',
    '@graph': [
      { '@type': 'WebPage', url: 'https://www.linkedin.com/in/asha-rao' },
      {
        '@type': 'Person',
        name: 'Asha Rao',
        givenName: 'Asha',
        familyName: 'Rao',
        jobTitle: ['Staff Engineer'],
        address: { addressLocality: 'Bengaluru', addressCountry: 'IN' },
        image: { contentUrl: 'https://media.licdn.com/x.jpg' },
        alumniOf: [{ name: 'IIT Bombay', startDate: '2011', endDate: '2015' }],
        worksFor: [{ name: 'Initech' }],
      },
    ],
  })}</script></head><body></body></html>`;

  const parsed = parsePublicProfileHtml(html, 'asha-rao');
  assert.equal(parsed?.profile.fullName, 'Asha Rao');
  assert.equal(parsed?.profile.headline, 'Staff Engineer');
  assert.equal(parsed?.profile.location?.full, 'Bengaluru, IN');
  const full = parsePublicProfileHtml(`<script type="application/ld+json">${JSON.stringify({'@type':'Person',name:'A B',address:{addressLocality:'Seattle, Washington, United States',addressCountry:'US'}})}</script>`, 'a-b');
  assert.equal(full?.profile.location?.full, 'Seattle, Washington, United States', 'a comma-bearing locality must not get a redundant country appended');
  assert.equal(full?.profile.location?.city, 'Seattle');
  assert.equal(parsed?.education[0]?.school, 'IIT Bombay');
  assert.equal(parsed?.experience[0]?.company?.name, 'Initech');
});

test('drops asterisk-masked values instead of reporting them', () => {
  const html = `<script type="application/ld+json">${JSON.stringify({'@type':'Person',name:'Bill Gates',jobTitle:['********'],worksFor:[{name:'*********'},{name:'Gates Foundation'}]})}</script>`;
  const parsed = parsePublicProfileHtml(html, 'williamhgates');
  assert.equal(parsed?.profile.headline, undefined);
  assert.equal(parsed?.experience.length, 1);
  assert.equal(parsed?.experience[0]?.company?.name, 'Gates Foundation');
});

test('tells an auth wall apart from a page that simply lacks JSON-LD', () => {
  // The distinction decides what the API can honestly report: an auth wall
  // means "unreadable without a session", not "no such profile".
  assert.equal(
    detectPublicFailure('<html><body><a href="/authwall?trk=x">Join now to see</a></body></html>'),
    'auth-wall'
  );
  assert.equal(
    detectPublicFailure('<html><body><h1>Some page</h1></body></html>'),
    'no-structured-data'
  );
});

test('returns null for an auth-walled page with no JSON-LD', () => {
  assert.equal(parsePublicProfileHtml('<html><body>Sign in</body></html>', 'asha-rao'), null);
});

/* ───────────────────────────────── result ──────────────────────────────── */

console.log(
  failures === 0 ? '\nAll self-tests passed.\n' : `\n${failures} self-test(s) failed.\n`
);
process.exit(failures === 0 ? 0 : 1);

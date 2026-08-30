import { Badge, Code, Section } from './ui';

/* ─────────────────────────── How it works ─────────────────────────────── */

const STEPS = [
  {
    n: '01',
    title: 'Parse the URL',
    body: 'Regional subdomains, tracking query strings, trailing sub-paths and unicode vanity names all resolve to the same profile identifier. Company and school pages are rejected with a message that says so.',
    accent: 'from-brand-500 to-brand-600',
  },
  {
    n: '02',
    title: 'Call Voyager',
    body: 'LinkedIn’s own web app talks to an internal API at /voyager/api. It authenticates with the session cookie plus a CSRF echo — no OAuth, no tokens. The server holds one such session and asks it for the profile.',
    accent: 'from-brand-600 to-plum-500',
  },
  {
    n: '03',
    title: 'Resolve the entity graph',
    body: 'The response is a normalised graph, not a document: every entity flattened into one array, related by URN. Rendered order lives in a separate index, so the resolver walks that rather than reading the array directly.',
    accent: 'from-plum-500 to-plum-600',
  },
  {
    n: '04',
    title: 'Map to a stable schema',
    body: 'LinkedIn’s internal field names change between generations. The mapper reads through candidate-key lists and emits one contract — so the shape you integrate against outlives their refactors.',
    accent: 'from-plum-600 to-flame-500',
  },
];

export function HowItWorks() {
  return (
    <Section
      id="how"
      tone="tinted"
      eyebrow="How it works"
      title="Four steps between a URL and a schema"
      lead="There is no official API for this. The data comes from the same endpoint linkedin.com calls while a profile page renders — which means the interesting work is in reading their format faithfully."
    >
      <div className="grid gap-5 sm:grid-cols-2">
        {STEPS.map((step) => (
          <div key={step.n} className="card p-6">
            <div
              className={`inline-flex size-10 items-center justify-center rounded-xl bg-gradient-to-br ${step.accent} font-mono text-sm font-bold text-white`}
            >
              {step.n}
            </div>
            <h3 className="mt-4 text-lg font-semibold text-slate-900">{step.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.body}</p>
          </div>
        ))}
      </div>

      <div className="card mt-6 overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            What a Voyager response actually looks like
          </p>
        </div>
        <pre className="scroll-x bg-slate-900 p-5 text-xs leading-relaxed">
          <code className="font-mono text-slate-300">{`{
  "data": {
    "*profile": "urn:li:fsd_profile:ACoAA…",        `}<span className="text-slate-500">{`// an index, not the data`}</span>{`
    "*profilePositionGroups": "urn:li:collection:abc"
  },
  "included": [                                     `}<span className="text-slate-500">{`// every entity, flattened`}</span>{`
    { "$type": "…profile.Profile",  "entityUrn": "urn:li:fsd_profile:ACoAA…", "firstName": "…" },
    { "$type": "…profile.Position", "entityUrn": "urn:li:fsd_profilePosition:1", "title": "…" },
    { "$type": "…organization.Company", "entityUrn": "urn:li:fsd_company:99", "name": "…" }
  ]
}`}</code>
        </pre>
        <p className="px-5 py-4 text-sm leading-relaxed text-slate-600">
          Reading <Code>included</Code> directly gives you someone&apos;s jobs shuffled — LinkedIn
          returns entities in arbitrary order and keeps the rendered order in the{' '}
          <Code>*</Code>-prefixed index. Positions also nest one level deeper, grouped by employer,
          which is why the UI shows &ldquo;three roles at one company&rdquo; as a single block.
        </p>
      </div>
    </Section>
  );
}

/* ─────────────────────────── What you get ─────────────────────────────── */

const FIELD_GROUPS = [
  {
    title: 'Identity',
    tone: 'brand' as const,
    fields: [
      'firstName / lastName / fullName',
      'headline',
      'summary (the About section)',
      'location — full, city, state, country',
      'industry',
      'pronouns',
      'profileUrn / memberId',
    ],
  },
  {
    title: 'Images',
    tone: 'plum' as const,
    fields: [
      'photo — every rendition, 800 down to 100',
      'backgroundImage',
      'company and school logos',
      'width and height on each artifact',
    ],
  },
  {
    title: 'Experience',
    tone: 'flame' as const,
    fields: [
      'title, description, location',
      'company — name, URN, page URL, logo, industry',
      'employmentType, workplaceType',
      'dates with duration and rendered text',
      'per-role skills',
    ],
  },
  {
    title: 'Education & credentials',
    tone: 'green' as const,
    fields: [
      'school, degree, fieldOfStudy, grade',
      'skills with endorsement counts',
      'certifications with issuer and URL',
      'languages with proficiency',
      'projects, publications, honors, courses, volunteering',
    ],
  },
];

export function WhatYouGet() {
  return (
    <Section
      id="fields"
      eyebrow="Response schema"
      title="Everything the profile page shows"
      lead={
        <>
          A field LinkedIn did not expose is <em>omitted</em>, never set to{' '}
          <Code>null</Code> — so you can tell &ldquo;not visible&rdquo; apart from
          &ldquo;empty&rdquo;. Array sections always exist, possibly empty, so client code needs no
          guards.
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-2">
        {FIELD_GROUPS.map((group) => (
          <div key={group.title} className="card p-6">
            <Badge tone={group.tone}>{group.title}</Badge>
            <ul className="mt-4 space-y-2">
              {group.fields.map((field) => (
                <li key={field} className="flex gap-2.5 text-sm text-slate-700">
                  <span className="mt-2 size-1 shrink-0 rounded-full bg-slate-300" />
                  <span className="font-mono text-[0.8rem]">{field}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="card mt-6 p-6">
        <h3 className="font-semibold text-slate-900">Dates come in three forms</h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          LinkedIn&apos;s own dates are partial — many entries carry only a year. Rather than invent
          precision, every date is returned three ways and you pick:
        </p>
        <pre className="scroll-x mt-4 rounded-xl bg-slate-900 p-4 text-xs">
          <code className="font-mono text-slate-300">{`{ "year": 2021, "month": 3, "iso": "2021-03-01", "text": "Mar 2021" }`}</code>
        </pre>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          <Code>iso</Code> appears only when the date is complete enough to be unambiguous. Ranges
          add <Code>current</Code>, <Code>durationMonths</Code> — counted inclusively, the way
          LinkedIn counts tenure — and a rendered <Code>text</Code>.
        </p>
      </div>
    </Section>
  );
}

/* ─────────────────────────── Limitations ──────────────────────────────── */

const LIMITS = [
  {
    title: 'It rides on an undocumented API',
    body: 'Voyager is internal and unversioned. LinkedIn can rename a field or bump a projection version without notice. Recovery is usually a one-line change, but it will eventually be needed.',
  },
  {
    title: 'You only see what the account sees',
    body: 'The server holds one LinkedIn session, and Voyager returns exactly what that member is allowed to view. Some profiles are restricted to their own network. Anything withheld is listed in meta.warnings rather than silently dropped.',
  },
  {
    title: 'LinkedIn revokes sessions used from datacenters',
    body: 'A cookie minted in a browser and then presented from a cloud IP reads as a stolen session. It gets revoked — often after a request or two. A residential proxy is the real fix; without one, expect this deployment to degrade to public data.',
  },
  {
    title: 'Rate limits are account-scoped',
    body: 'Roughly one to two profile fetches per minute per session. Sustained bursts restrict the account, not just the request, so calls are serialised behind a deliberate delay and cached.',
  },
  {
    title: 'Contact details are currently unavailable',
    body: 'LinkedIn retired the entire legacy endpoint family in 2026 — it answers 410 Gone. Email, phone and endorsement counts came from there. The current endpoint supplies everything else.',
  },
  {
    title: 'Image URLs expire',
    body: 'LinkedIn signs its media URLs with an expiry, typically weeks out. Re-fetch or re-host anything you need to keep.',
  },
];

export function Limitations() {
  return (
    <Section
      id="limits"
      tone="tinted"
      eyebrow="Known limitations"
      title="What this cannot do, stated plainly"
      lead="Every one of these is a property of the approach rather than a bug. Knowing them up front is the difference between a demo and something you can build on."
    >
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {LIMITS.map((limit) => (
          <div key={limit.title} className="card p-6">
            <h3 className="font-semibold text-slate-900">{limit.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{limit.body}</p>
          </div>
        ))}
      </div>

      <div className="mt-8 rounded-2xl border border-slate-200 bg-slate-100/70 p-6">
        <h3 className="font-semibold text-slate-900">A note on responsible use</h3>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
          This was built as an engineering exercise that explicitly asked for LinkedIn&apos;s APIs
          to be reverse engineered using one&apos;s own credentials. Automated access is contrary to
          LinkedIn&apos;s User Agreement, and this reads only data the authenticated account can
          already see in a browser. It is meant for evaluation and learning — not bulk collection or
          resale of personal data. Credentials never enter the repository.
        </p>
      </div>
    </Section>
  );
}

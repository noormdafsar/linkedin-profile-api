import { useState } from 'react';
import { Badge, Code, Section } from './ui';

const ENDPOINTS = [
  {
    method: 'GET',
    path: '/api/v1/profile',
    summary: 'Fetch a profile as structured JSON.',
    params: [
      ['url', 'Any LinkedIn member profile URL, or a bare vanity name.'],
      ['refresh', 'Bypass the response cache for this call.'],
      ['compact', 'Omit sections that came back empty.'],
    ],
  },
  {
    method: 'POST',
    path: '/api/v1/profile',
    summary: 'Same, with the URL in a JSON body.',
    params: [['url', 'Required. The profile URL.']],
  },
  {
    method: 'GET',
    path: '/health',
    summary: 'Liveness. Never calls LinkedIn, so a monitor cannot burn the rate budget.',
    params: [],
  },
  {
    method: 'GET',
    path: '/health/session',
    summary: 'Readiness — proves the server’s LinkedIn cookie still works. 503 when it does not.',
    params: [],
  },
  {
    method: 'GET',
    path: '/openapi.json',
    summary: 'Full OpenAPI 3.1 description of everything above.',
    params: [],
  },
];

const SNIPPETS = {
  curl: `curl -s "https://YOUR-DEPLOYMENT/api/v1/profile\\
  ?url=https://www.linkedin.com/in/williamhgates/" | jq`,

  javascript: `const res = await fetch(
  "https://YOUR-DEPLOYMENT/api/v1/profile?url=" +
    encodeURIComponent("https://www.linkedin.com/in/williamhgates/")
);

if (!res.ok) {
  const { error } = await res.json();
  throw new Error(\`\${error.code}: \${error.message}\`);
}

const { profile, experience, skills } = await res.json();
console.log(profile.fullName, experience.length, skills.length);`,

  python: `import requests

res = requests.get(
    "https://YOUR-DEPLOYMENT/api/v1/profile",
    params={"url": "https://www.linkedin.com/in/williamhgates/"},
    timeout=30,
)

if not res.ok:
    err = res.json()["error"]
    raise RuntimeError(f"{err['code']}: {err['message']}")

data = res.json()
print(data["profile"]["fullName"], len(data["experience"]))`,
} as const;

type Language = keyof typeof SNIPPETS;

const ERROR_CODES: Array<[string, string, string]> = [
  ['INVALID_PROFILE_URL', '400', 'Not a /in/ member profile URL.'],
  ['PROFILE_NOT_FOUND', '404', 'No such profile, or invisible to the server’s session.'],
  ['RATE_LIMITED', '429', 'This API’s own per-IP limit.'],
  ['LINKEDIN_RATE_LIMITED', '429', 'LinkedIn is throttling the server session.'],
  ['LINKEDIN_AUTH_FAILED', '502', 'The session cookie was rejected or revoked.'],
  ['LINKEDIN_CHALLENGE', '502', 'LinkedIn served a CAPTCHA to the server.'],
  ['LINKEDIN_ENDPOINT_RETIRED', '502', 'LinkedIn withdrew the endpoint (410 Gone).'],
];

export function ApiDocs() {
  const [language, setLanguage] = useState<Language>('curl');

  return (
    <Section
      id="api"
      eyebrow="API"
      title="One endpoint you actually need"
      lead={
        <>
          No SDK, no auth dance. A <Code>GET</Code> with a <Code>url</Code> parameter returns the
          whole profile. Everything else is health and metadata.
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-5">
        {/* Endpoint list */}
        <div className="space-y-3 lg:col-span-2">
          {ENDPOINTS.map((endpoint) => (
            <div key={`${endpoint.method} ${endpoint.path}`} className="card p-4">
              <div className="flex items-center gap-2">
                <Badge tone={endpoint.method === 'GET' ? 'brand' : 'plum'} mono>
                  {endpoint.method}
                </Badge>
                <code className="font-mono text-sm text-slate-800">{endpoint.path}</code>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{endpoint.summary}</p>
              {endpoint.params.length > 0 && (
                <dl className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                  {endpoint.params.map(([name, description]) => (
                    <div key={name} className="flex gap-2 text-xs">
                      <dt className="shrink-0 font-mono text-brand-600">{name}</dt>
                      <dd className="text-slate-500">{description}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          ))}
        </div>

        {/* Snippets */}
        <div className="lg:col-span-3">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900">
            <div className="flex gap-1 border-b border-white/10 p-2">
              {(Object.keys(SNIPPETS) as Language[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLanguage(key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition ${
                    language === key
                      ? 'bg-white/10 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {key === 'javascript' ? 'JavaScript' : key === 'curl' ? 'cURL' : 'Python'}
                </button>
              ))}
            </div>
            <pre className="scroll-x p-5 text-xs leading-relaxed">
              <code className="font-mono text-slate-300">{SNIPPETS[language]}</code>
            </pre>
          </div>

          <div className="card mt-6 overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Error codes
              </p>
              <p className="mt-1 text-sm text-slate-600">
                Every failure returns <Code>{`{ error: { code, message } }`}</Code>, so clients
                branch on <Code>code</Code> rather than parsing prose.
              </p>
            </div>
            <div className="scroll-x">
              <table className="w-full text-left text-sm">
                <tbody className="divide-y divide-slate-100">
                  {ERROR_CODES.map(([code, status, meaning]) => (
                    <tr key={code}>
                      <td className="whitespace-nowrap px-5 py-2.5 font-mono text-xs text-brand-700">
                        {code}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-400">{status}</td>
                      <td className="px-5 py-2.5 text-slate-600">{meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}

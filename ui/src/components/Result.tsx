import { useState } from 'react';
import type { ProfileResponse, ProfileSource } from '../lib/types';
import { ApiError, ERROR_GUIDANCE } from '../lib/api';
import { ProfileCard } from './ProfileCard';
import { JsonViewer } from './JsonViewer';
import { Badge, Code, Dot } from './ui';

/** Plain-English name for each upstream path the server can take. */
const SOURCE_LABELS: Record<ProfileSource, { label: string; detail: string }> = {
  'voyager-dash': {
    label: 'Voyager (authenticated)',
    detail: 'LinkedIn’s current internal API, using the server’s session cookie. Full fidelity.',
  },
  'voyager-profile-view': {
    label: 'Voyager legacy view',
    detail: 'The previous-generation endpoint. Thinner, and now retired by LinkedIn.',
  },
  'public-page': {
    label: 'Public page (degraded)',
    detail:
      'The logged-out profile page, parsed from its JSON-LD block. No skills, certifications or descriptions — LinkedIn does not show those to anonymous visitors.',
  },
};

export function Result({ data, error }: { data?: ProfileResponse; error?: unknown }) {
  const [tab, setTab] = useState<'rendered' | 'json'>('rendered');

  if (error) return <ErrorPanel error={error} />;
  if (!data) return null;

  const { meta } = data;
  const partial = meta.completeness === 'partial';

  return (
    <div className="container-page animate-rise pb-20">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* ── What the server actually did ─────────────────────────────── */}
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-slate-100 px-5 py-4">
            <Stat
              label="Completeness"
              value={
                <span className="inline-flex items-center gap-1.5">
                  <Dot tone={partial ? 'amber' : 'green'} />
                  {partial ? 'Partial' : 'Full'}
                </span>
              }
            />
            <Stat label="Took" value={`${(meta.durationMs / 1000).toFixed(2)}s`} mono />
            <Stat
              label="Cache"
              value={
                <span className="inline-flex items-center gap-1.5">
                  <Dot tone={meta.cached ? 'green' : 'slate'} />
                  {meta.cached ? 'HIT — no LinkedIn call' : 'MISS — fetched live'}
                </span>
              }
            />
            <Stat label="Identifier" value={meta.publicIdentifier} mono />
          </div>

          <div className="px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Where this data came from
            </p>
            <ul className="mt-3 space-y-2.5">
              {meta.sources.map((source) => {
                const info = SOURCE_LABELS[source];
                return (
                  <li key={source} className="flex gap-3">
                    <span
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${
                        source === 'public-page' ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-800">{info.label}</p>
                      <p className="text-sm leading-relaxed text-slate-500">{info.detail}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          {meta.warnings.length > 0 && (
            <div className="border-t border-amber-200 bg-amber-50/70 px-5 py-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
                What the server could not load
              </p>
              <ul className="mt-2 space-y-1.5">
                {meta.warnings.map((warning, index) => (
                  <li key={index} className="text-sm leading-relaxed text-amber-900">
                    {warning}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-relaxed text-amber-700">
                These are reported rather than hidden. A section missing here means LinkedIn
                refused it for this session — not that the profile is empty.
              </p>
            </div>
          )}
        </div>

        {/* ── Rendered / raw toggle ────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-4">
          <div className="inline-flex rounded-full border border-slate-200 bg-white p-1">
            {(['rendered', 'json'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
                  tab === value
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {value === 'rendered' ? 'Rendered' : 'Raw JSON'}
              </button>
            ))}
          </div>

          <p className="hidden text-sm text-slate-500 sm:block">
            Both views show the same response — nothing is added client-side.
          </p>
        </div>

        {tab === 'rendered' ? (
          <ProfileCard data={data} />
        ) : (
          <JsonViewer value={data} filename={`${meta.publicIdentifier}.json`} />
        )}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={`mt-0.5 text-sm text-slate-800 ${mono ? 'font-mono' : ''}`}>{value}</p>
    </div>
  );
}

function ErrorPanel({ error }: { error: unknown }) {
  const apiError = error instanceof ApiError ? error : undefined;
  const code = apiError?.code ?? 'INTERNAL_ERROR';
  const guidance = ERROR_GUIDANCE[code];

  return (
    <div className="container-page animate-rise pb-20">
      <div className="card mx-auto max-w-3xl overflow-hidden border-rose-200">
        <div className="flex items-center gap-3 border-b border-rose-100 bg-rose-50 px-5 py-4">
          <span className="flex size-8 items-center justify-center rounded-full bg-rose-100 text-rose-600">
            !
          </span>
          <div>
            <p className="font-semibold text-rose-900">Request failed</p>
            <p className="font-mono text-xs text-rose-600">
              {code}
              {apiError && ` · HTTP ${apiError.status}`}
            </p>
          </div>
        </div>

        <div className="space-y-4 px-5 py-5">
          {guidance && <p className="leading-relaxed text-slate-700">{guidance}</p>}

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              What the API returned
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              {error instanceof Error ? error.message : String(error)}
            </p>
          </div>

          {typeof apiError?.details === 'string' && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Detail
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{apiError.details}</p>
            </div>
          )}

          <p className="border-t border-slate-100 pt-4 text-sm text-slate-500">
            Every failure returns the same envelope — <Code>{`{ error: { code, message } }`}</Code>{' '}
            — so a client can branch on <Code>code</Code> without parsing prose.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Session banner shown when the backend reports a degraded LinkedIn session. */
export function SessionBanner({
  reason,
  retryInSeconds,
}: {
  reason?: string;
  retryInSeconds?: number;
}) {
  return (
    <div className="border-b border-amber-200 bg-amber-50">
      <div className="container-page flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
        <Badge tone="flame">Degraded</Badge>
        <span className="text-amber-900">
          The server’s LinkedIn session is not currently valid, so results will fall back to public
          data only.
        </span>
        {retryInSeconds !== undefined && retryInSeconds > 0 && (
          <span className="font-mono text-xs text-amber-700">
            retrying in {retryInSeconds}s
          </span>
        )}
        {reason && <span className="w-full text-xs text-amber-700">{reason}</span>}
      </div>
    </div>
  );
}

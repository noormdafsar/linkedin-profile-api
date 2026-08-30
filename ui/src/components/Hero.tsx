import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge } from './ui';

const EXAMPLES = [
  { label: 'Bill Gates', url: 'https://www.linkedin.com/in/williamhgates/' },
  { label: 'Satya Nadella', url: 'https://www.linkedin.com/in/satyanadella/' },
  { label: 'Reid Hoffman', url: 'https://www.linkedin.com/in/reidhoffman/' },
];

export function Hero({
  onSubmit,
  onCancel,
  loading,
  initialUrl,
}: {
  onSubmit: (url: string, refresh: boolean) => void;
  onCancel: () => void;
  loading: boolean;
  initialUrl: string;
}) {
  const [url, setUrl] = useState(initialUrl);
  const [refresh, setRefresh] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = url.trim();
    if (!trimmed || loading) return;
    onSubmit(trimmed, refresh);
  }

  return (
    <header className="hero-mesh relative overflow-hidden border-b border-slate-200">
      <div className="container-page relative py-20 sm:py-28">
        <div className="mx-auto max-w-3xl text-center">
          <Badge tone="brand">
            <span className="size-1.5 rounded-full bg-brand-500" aria-hidden="true" />
            Reverse-engineered from LinkedIn&apos;s internal Voyager API
          </Badge>

          <h1 className="mt-6 text-4xl font-extrabold leading-[1.1] tracking-tight text-slate-900 sm:text-6xl">
            A LinkedIn profile URL in.
            <br />
            <span className="text-gradient">Structured JSON out.</span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-slate-600">
            Name, headline, location, about, experience, education, skills, certifications,
            languages and every image size — parsed out of LinkedIn&apos;s own entity graph and
            returned as a stable schema. Paste a URL and watch it work.
          </p>
        </div>

        <form onSubmit={submit} className="mx-auto mt-10 max-w-3xl">
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white/80 p-3 shadow-lg shadow-brand-900/5 backdrop-blur sm:flex-row sm:items-center sm:rounded-full sm:p-2 sm:pl-5">
            <label htmlFor="profile-url" className="sr-only">
              LinkedIn profile URL
            </label>
            <input
              id="profile-url"
              ref={inputRef}
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.linkedin.com/in/williamhgates/"
              autoComplete="off"
              spellCheck={false}
              disabled={loading}
              className="min-w-0 flex-1 bg-transparent px-3 py-3 font-mono text-sm text-slate-900 outline-none placeholder:text-slate-400 disabled:opacity-60 sm:px-0"
            />

            {loading ? (
              <button
                type="button"
                onClick={onCancel}
                className="shrink-0 rounded-full bg-slate-900 px-6 py-3 text-sm font-semibold text-white transition hover:bg-slate-700"
              >
                Cancel
              </button>
            ) : (
              <button
                type="submit"
                disabled={!url.trim()}
                className="shrink-0 rounded-full bg-gradient-to-r from-brand-600 to-plum-600 px-7 py-3 text-sm font-semibold text-white shadow-md shadow-brand-600/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
              >
                Fetch profile
              </button>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
            <span className="text-slate-500">Try:</span>
            {EXAMPLES.map((example) => (
              <button
                key={example.url}
                type="button"
                disabled={loading}
                onClick={() => {
                  setUrl(example.url);
                  inputRef.current?.focus();
                }}
                className="rounded-full border border-slate-300 bg-white px-3 py-1 text-slate-700 transition hover:border-brand-400 hover:text-brand-700 disabled:opacity-50"
              >
                {example.label}
              </button>
            ))}

            <label className="ml-auto hidden cursor-pointer select-none items-center gap-2 text-slate-500 sm:flex">
              <input
                type="checkbox"
                checked={refresh}
                onChange={(e) => setRefresh(e.target.checked)}
                className="size-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              Bypass cache
            </label>
          </div>
        </form>
      </div>
    </header>
  );
}

/**
 * Live request status.
 *
 * There is one HTTP call with no progress events behind it, so a percentage bar
 * would be invented. What *is* true is how long we have been waiting and what
 * the server does at each stage, so the bar sweeps and the elapsed time counts
 * up — honest about the fact that the duration is unknown until it lands.
 */
export function RequestProgress({ startedAt }: { startedAt: number }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setElapsed(Date.now() - startedAt), 100);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const seconds = (elapsed / 1000).toFixed(1);

  // Staged commentary, driven purely by elapsed time and labelled as expected
  // behaviour rather than observed fact.
  const stage =
    elapsed < 700
      ? 'Validating the URL and resolving the profile identifier'
      : elapsed < 4000
        ? 'Calling LinkedIn’s Voyager API for the profile entity graph'
        : elapsed < 9000
          ? 'Still waiting — requests are deliberately spaced to stay under LinkedIn’s limits'
          : 'Taking longer than usual. LinkedIn may be throttling the server’s session.';

  return (
    <div className="container-page -mt-8 pb-10">
      <div className="card mx-auto max-w-3xl overflow-hidden p-5">
        <div className="flex items-center gap-3">
          <span className="size-2.5 shrink-0 animate-pulse-ring rounded-full bg-brand-500" />
          <p className="flex-1 text-sm font-medium text-slate-700">{stage}</p>
          <span className="font-mono text-sm tabular-nums text-slate-400">{seconds}s</span>
        </div>

        <div className="mt-4 h-1 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full w-1/4 animate-sweep rounded-full bg-gradient-to-r from-brand-500 to-plum-500" />
        </div>
      </div>
    </div>
  );
}

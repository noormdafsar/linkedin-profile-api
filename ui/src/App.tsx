import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchProfile, fetchSessionHealth } from './lib/api';
import type { HealthSession, ProfileResponse } from './lib/types';
import { Hero, RequestProgress } from './components/Hero';
import { Result, SessionBanner } from './components/Result';
import { HowItWorks, Limitations, WhatYouGet } from './components/Sections';
import { ApiDocs } from './components/ApiDocs';

const NAV = [
  { href: '#how', label: 'How it works' },
  { href: '#fields', label: 'Response' },
  { href: '#api', label: 'API' },
  { href: '#limits', label: 'Limitations' },
];

export default function App() {
  const [data, setData] = useState<ProfileResponse>();
  const [error, setError] = useState<unknown>();
  const [startedAt, setStartedAt] = useState<number>();
  const [health, setHealth] = useState<HealthSession | null>(null);

  // Held so a second submit, or Cancel, aborts the in-flight request rather
  // than racing it — otherwise a slow first response can overwrite a fast
  // second one and show the wrong profile.
  const controllerRef = useRef<AbortController>();
  const resultRef = useRef<HTMLDivElement>(null);

  const loading = startedAt !== undefined;

  useEffect(() => {
    void fetchSessionHealth().then(setHealth);
  }, []);

  const run = useCallback(async (url: string, refresh: boolean) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setData(undefined);
    setError(undefined);
    setStartedAt(Date.now());

    try {
      const profile = await fetchProfile(url, { refresh, signal: controller.signal });
      if (controller.signal.aborted) return;
      setData(profile);
      // Bring the answer into view; the form sits above the fold on a phone.
      window.setTimeout(
        () => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        60
      );
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
      setError(err);
    } finally {
      if (!controller.signal.aborted) setStartedAt(undefined);
    }

    // A request either proves the session works or reveals it does not, so
    // this is the natural moment to refresh the banner.
    void fetchSessionHealth().then(setHealth);
  }, []);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    setStartedAt(undefined);
  }, []);

  const degraded = health !== null && !health.sessionValid;

  return (
    <div className="min-h-screen">
      {degraded && (
        <SessionBanner
          reason={health?.hint ?? health?.reason}
          retryInSeconds={health?.circuit?.retryInSeconds}
        />
      )}

      <nav className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/80 backdrop-blur">
        <div className="container-page flex h-16 items-center justify-between gap-6">
          <a href="#top" className="flex items-center gap-2.5 font-semibold text-slate-900">
            <span className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-brand-600 to-plum-600 text-sm text-white">
              in
            </span>
            <span className="hidden sm:inline">Profile API</span>
          </a>

          <div className="hidden items-center gap-7 text-sm md:flex">
            {NAV.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="text-slate-600 transition hover:text-slate-900"
              >
                {item.label}
              </a>
            ))}
          </div>

          <a
            href="/openapi.json"
            target="_blank"
            rel="noreferrer noopener"
            className="rounded-full border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 transition hover:border-brand-400 hover:text-brand-700"
          >
            OpenAPI
          </a>
        </div>
      </nav>

      <main id="top">
        <Hero onSubmit={run} onCancel={cancel} loading={loading} initialUrl="" />

        {loading && startedAt !== undefined && <RequestProgress startedAt={startedAt} />}

        <div ref={resultRef}>
          {!loading && (data !== undefined || error !== undefined) && (
            <Result data={data} error={error} />
          )}
        </div>

        <HowItWorks />
        <WhatYouGet />
        <ApiDocs />
        <Limitations />
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="container-page flex flex-col gap-4 py-10 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold text-slate-900">LinkedIn Profile API</p>
            <p className="mt-1 text-sm text-slate-500">
              Built for an engineering challenge. Source, setup and approach notes are in the
              repository README.
            </p>
          </div>
          <div className="flex gap-4 text-sm">
            <a href="/openapi.json" className="text-slate-600 hover:text-brand-600">
              OpenAPI
            </a>
            <a href="/health" className="text-slate-600 hover:text-brand-600">
              Health
            </a>
            <a href="/health/session" className="text-slate-600 hover:text-brand-600">
              Session
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

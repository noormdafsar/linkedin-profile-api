import type { ReactNode } from 'react';

/** Small shared primitives, so section markup stays about content. */

export function Section({
  id,
  eyebrow,
  title,
  lead,
  children,
  tone = 'light',
}: {
  id?: string;
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
  tone?: 'light' | 'tinted';
}) {
  return (
    <section
      id={id}
      className={`py-16 sm:py-24 ${tone === 'tinted' ? 'bg-white' : 'bg-slate-50'}`}
    >
      <div className="container-page">
        <div className="max-w-2xl">
          {eyebrow && (
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-brand-600">
              {eyebrow}
            </p>
          )}
          <h2 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{title}</h2>
          {lead && <p className="mt-4 text-lg leading-relaxed text-slate-600">{lead}</p>}
        </div>
        <div className="mt-10">{children}</div>
      </div>
    </section>
  );
}

const BADGE_TONES = {
  brand: 'bg-brand-50 text-brand-700 ring-brand-200',
  plum: 'bg-purple-50 text-purple-700 ring-purple-200',
  flame: 'bg-orange-50 text-orange-700 ring-orange-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
} as const;

export type BadgeTone = keyof typeof BADGE_TONES;

export function Badge({
  children,
  tone = 'slate',
  mono = false,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  mono?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${
        BADGE_TONES[tone]
      } ${mono ? 'font-mono' : ''}`}
    >
      {children}
    </span>
  );
}

export function Dot({ tone = 'green' }: { tone?: 'green' | 'amber' | 'red' | 'slate' }) {
  const colour = {
    green: 'bg-emerald-500',
    amber: 'bg-amber-500',
    red: 'bg-rose-500',
    slate: 'bg-slate-400',
  }[tone];
  return <span className={`inline-block size-1.5 rounded-full ${colour}`} aria-hidden="true" />;
}

export function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.85em] text-slate-800">
      {children}
    </code>
  );
}

/** A labelled value; renders nothing when there is nothing to show. */
export function Field({ label, value }: { label: string; value?: ReactNode }) {
  if (value === undefined || value === null || value === '') return null;
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wider text-slate-400">{label}</dt>
      <dd className="mt-1 text-sm text-slate-800">{value}</dd>
    </div>
  );
}

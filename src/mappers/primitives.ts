import type { LiDate, LiDateRange, LiEntity, LiVectorImage } from '../linkedin/types';
import type { DateRange, Image, ImageArtifact, PartialDate } from '../schema/profile';

/* ──────────────────────────────── scalars ──────────────────────────────── */

/** Trimmed string, or `undefined` for anything blank / non-string. */
export function str(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

/**
 * First defined value among several candidate keys.
 *
 * LinkedIn renames fields between the legacy and dash generations
 * (`summary` -> `about`, `companyName` -> `company`), so nearly every mapping
 * needs to try a list of keys.
 */
export function pick(entity: LiEntity | undefined, ...keys: string[]): unknown {
  if (!entity) return undefined;
  for (const key of keys) {
    const value = entity[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

export function pickStr(entity: LiEntity | undefined, ...keys: string[]): string | undefined {
  return str(pick(entity, ...keys));
}

/**
 * Rich text arrives either as a plain string or as
 * `{ text: "...", attributes: [...] }`. We keep the text and drop the
 * annotations, which only describe bold/link spans.
 */
export function richText(value: unknown): string | undefined {
  if (typeof value === 'string') return str(value);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return str(obj['text']) ?? str(obj['textDirection']);
  }
  return undefined;
}

/**
 * LinkedIn enums are SCREAMING_SNAKE (`FULL_TIME`, `NATIVE_OR_BILINGUAL`).
 * Render them the way the UI does.
 */
export function humaniseEnum(value: unknown): string | undefined {
  const raw = str(value);
  if (!raw) return undefined;
  if (!/^[A-Z0-9_]+$/.test(raw)) return raw;
  return raw
    .toLowerCase()
    .split('_')
    .map((word, i) => (i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(' ');
}

/* ───────────────────────────────── dates ───────────────────────────────── */

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function toPartialDate(value: unknown): PartialDate | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as LiDate;

  const year = num(raw.year);
  const month = num(raw.month);
  const day = num(raw.day);
  if (year === undefined && month === undefined && day === undefined) return undefined;

  const date: PartialDate = {};
  if (year !== undefined) date.year = year;
  if (month !== undefined) date.month = month;
  if (day !== undefined) date.day = day;

  // Only emit an ISO string when there is no ambiguity to paper over.
  if (year !== undefined) {
    const m = month ?? 1;
    const d = day ?? 1;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      date.iso = `${pad4(year)}-${pad2(m)}-${pad2(d)}`;
    }
  }

  date.text = renderDate(year, month);
  return date;
}

function renderDate(year?: number, month?: number): string | undefined {
  if (year === undefined) return month ? MONTHS[month - 1] : undefined;
  if (month === undefined) return String(year);
  const name = MONTHS[month - 1];
  return name ? `${name} ${year}` : String(year);
}

/**
 * Map a `dateRange` into our {@link DateRange}, deriving "current", duration
 * and the human string LinkedIn renders under a role.
 *
 * `isCurrent` can be passed explicitly because some dash entities carry the
 * flag separately from the date range.
 */
export function toDateRange(value: unknown, isCurrent?: boolean): DateRange {
  const raw = (value ?? {}) as LiDateRange;
  const start = toPartialDate(raw.start);
  const end = toPartialDate(raw.end);
  const current = isCurrent ?? (Boolean(start) && !end);

  const range: DateRange = { current };
  if (start) range.start = start;
  if (end) range.end = end;

  const months = monthsBetween(start, end, current);
  if (months !== undefined) range.durationMonths = months;

  const startText = start?.text;
  const endText = end?.text ?? (current ? 'Present' : undefined);
  if (startText || endText) {
    const span = [startText, endText].filter(Boolean).join(' - ');
    const duration = months !== undefined ? formatDuration(months) : undefined;
    range.text = duration ? `${span} · ${duration}` : span;
  }

  return range;
}

function monthsBetween(
  start: PartialDate | undefined,
  end: PartialDate | undefined,
  current: boolean
): number | undefined {
  if (!start?.year) return undefined;

  const startMonths = start.year * 12 + ((start.month ?? 1) - 1);

  let endMonths: number;
  if (end?.year) {
    endMonths = end.year * 12 + ((end.month ?? 12) - 1);
  } else if (current) {
    const now = new Date();
    endMonths = now.getUTCFullYear() * 12 + now.getUTCMonth();
  } else {
    return undefined;
  }

  // Inclusive of both endpoints, matching how LinkedIn counts tenure.
  return Math.max(0, endMonths - startMonths + 1);
}

export function formatDuration(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(`${years} yr${years === 1 ? '' : 's'}`);
  if (rest > 0) parts.push(`${rest} mo${rest === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' ') : 'Less than a month';
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const pad4 = (n: number) => String(n).padStart(4, '0');

/* ───────────────────────────────── images ──────────────────────────────── */

/**
 * Resolve LinkedIn's responsive-image descriptor into absolute URLs.
 *
 * The wire shape is a CDN root plus per-size path segments:
 *   { rootUrl: "https://media.licdn.com/dms/image/.../",
 *     artifacts: [ { width: 100, fileIdentifyingUrlPathSegment: "100_100/0/16..." }, ... ] }
 *
 * The descriptor can be buried at several depths depending on the endpoint, so
 * this walks the common wrappers before giving up.
 */
export function toImage(value: unknown): Image | undefined {
  const vector = findVectorImage(value);
  if (!vector?.rootUrl || !Array.isArray(vector.artifacts)) return undefined;

  const artifacts: ImageArtifact[] = [];
  for (const artifact of vector.artifacts) {
    const segment = str(artifact?.fileIdentifyingUrlPathSegment);
    if (!segment) continue;
    const entry: ImageArtifact = { url: `${vector.rootUrl}${segment}` };
    const width = num(artifact?.width);
    const height = num(artifact?.height);
    if (width !== undefined) entry.width = width;
    if (height !== undefined) entry.height = height;
    artifacts.push(entry);
  }

  if (artifacts.length === 0) return undefined;

  // Largest rendition first — that is what a consumer almost always wants.
  artifacts.sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  const largest = artifacts[0];
  if (!largest) return undefined;

  return { url: largest.url, artifacts };
}

/** Depth-limited search for the `{ rootUrl, artifacts }` shape. */
function findVectorImage(value: unknown, depth = 0): LiVectorImage | undefined {
  if (!value || typeof value !== 'object' || depth > 4) return undefined;

  const obj = value as Record<string, unknown>;
  if (typeof obj['rootUrl'] === 'string' && Array.isArray(obj['artifacts'])) {
    return obj as LiVectorImage;
  }

  // Wrappers LinkedIn actually uses, checked before a blind scan.
  const known = [
    'vectorImage',
    'displayImageReference',
    'displayImage',
    'image',
    'picture',
    'logo',
    'croppedImage',
    'originalImage',
    'backgroundImage',
    'profilePicture',
    'logoResolutionResult',
    'com.linkedin.common.VectorImage',
  ];
  for (const key of known) {
    const found = findVectorImage(obj[key], depth + 1);
    if (found) return found;
  }

  for (const nested of Object.values(obj)) {
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const found = findVectorImage(nested, depth + 1);
      if (found) return found;
    }
  }

  return undefined;
}

/* ─────────────────────────────── collections ───────────────────────────── */

/** Drop `undefined` entries and objects that ended up with no useful keys. */
export function compactList<T extends object>(items: Array<T | undefined>): T[] {
  return items.filter((item): item is T => {
    if (!item) return false;
    return Object.values(item).some(
      (v) =>
        v !== undefined &&
        v !== null &&
        !(Array.isArray(v) && v.length === 0) &&
        !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 1 && 'current' in v)
    );
  });
}

/**
 * Strip `undefined` values in place, so an absent LinkedIn field is an absent
 * JSON key rather than an explicit `null` the caller has to special-case.
 */
export function prune<T extends object>(obj: T): T {
  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (record[key] === undefined) delete record[key];
  }
  return obj;
}

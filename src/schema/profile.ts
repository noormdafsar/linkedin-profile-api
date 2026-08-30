import { z } from 'zod';

/**
 * The public contract of this API.
 *
 * Design rules, applied consistently:
 *  - Every field is optional-by-absence rather than `null`-filled: if LinkedIn
 *    did not expose it to our session, the key is simply omitted. Callers can
 *    then distinguish "not visible" from "empty".
 *  - Array sections are always present, possibly empty. `profile.skills` never
 *    being `undefined` keeps client code free of guards.
 *  - Dates are returned in *three* forms because LinkedIn's own data is
 *    partial: a month-precision object, an ISO string when a full date exists,
 *    and the human text LinkedIn would render.
 */

/** A LinkedIn date, which may carry only a year, or a year and month. */
export interface PartialDate {
  year?: number;
  month?: number;
  day?: number;
  /** ISO-8601 date, only when the date is complete enough to be unambiguous. */
  iso?: string;
  /** Human rendering, e.g. "Mar 2021" or "2018". */
  text?: string;
}

export interface DateRange {
  start?: PartialDate;
  end?: PartialDate;
  /** True when LinkedIn marks the entry as ongoing (no end date). */
  current: boolean;
  /** Whole months between start and end (or now). Absent if start is unknown. */
  durationMonths?: number;
  /** e.g. "Mar 2021 - Present · 3 yrs 5 mos". */
  text?: string;
}

/** One rendition of a LinkedIn-hosted image. */
export interface ImageArtifact {
  width?: number;
  height?: number;
  url: string;
}

export interface Image {
  /** Highest-resolution rendition available. */
  url: string;
  artifacts: ImageArtifact[];
}

export interface Location {
  /** LinkedIn's own single-line rendering, e.g. "Seattle, Washington, United States". */
  full?: string;
  city?: string;
  state?: string;
  country?: string;
  countryCode?: string;
  postalCode?: string;
}

export interface Company {
  name?: string;
  urn?: string;
  /** Public company page, when the position is linked to a real company entity. */
  url?: string;
  logo?: Image;
  industry?: string;
  staffCountRange?: string;
}

export interface Experience {
  title?: string;
  company?: Company;
  /** "Full-time", "Contract", "Internship", ... */
  employmentType?: string;
  /** "Remote", "Hybrid", "On-site". */
  workplaceType?: string;
  location?: string;
  description?: string;
  dates: DateRange;
  /** Skills LinkedIn associates with this specific role. */
  skills: string[];
}

export interface Education {
  school?: string;
  schoolUrn?: string;
  schoolUrl?: string;
  schoolLogo?: Image;
  degree?: string;
  fieldOfStudy?: string;
  grade?: string;
  activities?: string;
  description?: string;
  dates: DateRange;
}

export interface Skill {
  name: string;
  endorsementCount?: number;
  /** e.g. "Passed LinkedIn Skill Assessment". */
  insights: string[];
}

export interface Certification {
  name?: string;
  authority?: string;
  authorityUrn?: string;
  authorityLogo?: Image;
  licenseNumber?: string;
  url?: string;
  dates: DateRange;
}

export interface Language {
  name?: string;
  /** LinkedIn's enum, humanised: "Native or bilingual proficiency", etc. */
  proficiency?: string;
}

export interface Project {
  name?: string;
  description?: string;
  url?: string;
  dates: DateRange;
}

export interface Publication {
  name?: string;
  publisher?: string;
  description?: string;
  url?: string;
  publishedOn?: PartialDate;
}

export interface Honor {
  title?: string;
  issuer?: string;
  description?: string;
  issuedOn?: PartialDate;
}

export interface Course {
  name?: string;
  number?: string;
}

export interface Volunteer {
  role?: string;
  organization?: string;
  cause?: string;
  description?: string;
  dates: DateRange;
}

export interface ContactInfo {
  emailAddress?: string;
  phoneNumbers: Array<{ number: string; type?: string }>;
  websites: Array<{ url: string; label?: string }>;
  twitterHandles: string[];
  instantMessengers: Array<{ handle: string; provider?: string }>;
  birthDate?: PartialDate;
  address?: string;
  /** When the two members are connected, LinkedIn exposes the connect date. */
  connectedAt?: string;
}

export interface ProfileBasics {
  publicIdentifier?: string;
  profileUrl?: string;
  profileUrn?: string;
  memberId?: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  /** Phonetic or preferred name LinkedIn shows next to the legal name. */
  preferredName?: string;
  pronouns?: string;
  headline?: string;
  /** The "About" section. */
  summary?: string;
  location?: Location;
  industry?: string;
  photo?: Image;
  backgroundImage?: Image;
  /** Present only for accounts that expose these signals to our session. */
  followerCount?: number;
  connectionCount?: number;
  openToWork?: boolean;
  hiring?: boolean;
  premium?: boolean;
  influencer?: boolean;
  verified?: boolean;
  /** Locales the member maintains a translated profile in. */
  supportedLocales: string[];
  defaultLocale?: string;
}

export type ProfileSource = 'voyager-dash' | 'voyager-profile-view' | 'public-page';

export interface ProfileMeta {
  requestedUrl: string;
  publicIdentifier: string;
  canonicalUrl: string;
  /** Which upstream strategies actually contributed data. */
  sources: ProfileSource[];
  /** True when this body was served from cache rather than fetched. */
  cached: boolean;
  fetchedAt: string;
  durationMs: number;
  /** Sections LinkedIn refused or returned empty, with the reason. */
  warnings: string[];
  /**
   * `full` when the authenticated Voyager path succeeded, `partial` when only
   * the logged-out public page could be parsed.
   */
  completeness: 'full' | 'partial';
}

export interface ProfileResponse {
  meta: ProfileMeta;
  profile: ProfileBasics;
  contact?: ContactInfo;
  experience: Experience[];
  education: Education[];
  skills: Skill[];
  certifications: Certification[];
  languages: Language[];
  projects: Project[];
  publications: Publication[];
  honors: Honor[];
  courses: Course[];
  volunteer: Volunteer[];
}

/* ─────────────────────────── request validation ─────────────────────────── */

export const ProfileQuerySchema = z.object({
  url: z.string().trim().min(1).optional(),
  /** Convenience alias so callers can pass a bare vanity name. */
  username: z.string().trim().min(1).optional(),
  /** `?refresh=true` bypasses the response cache for this call. */
  refresh: z
    .union([z.literal('true'), z.literal('false'), z.literal('1'), z.literal('0')])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  /** Omit empty sections from the response entirely. */
  compact: z
    .union([z.literal('true'), z.literal('false'), z.literal('1'), z.literal('0')])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

export const ProfileBodySchema = z.object({
  url: z.string().trim().min(1).optional(),
  username: z.string().trim().min(1).optional(),
  refresh: z.boolean().optional(),
  compact: z.boolean().optional(),
});

export type ProfileQuery = z.infer<typeof ProfileQuerySchema>;

/**
 * Mirror of the API's response contract (`src/schema/profile.ts` on the server).
 *
 * Kept as a hand-written copy rather than imported across the project boundary:
 * the UI builds independently of the server's tsconfig, and the shape is the
 * public API surface anyway — if it drifts, that is a breaking change worth
 * noticing here.
 *
 * Note the optionality. The server omits a field entirely when LinkedIn did not
 * expose it, so `undefined` genuinely means "not visible", never "empty".
 */

export interface PartialDate {
  year?: number;
  month?: number;
  day?: number;
  iso?: string;
  text?: string;
}

export interface DateRange {
  start?: PartialDate;
  end?: PartialDate;
  current: boolean;
  durationMonths?: number;
  text?: string;
}

export interface ImageArtifact {
  width?: number;
  height?: number;
  url: string;
}

export interface Image {
  url: string;
  artifacts: ImageArtifact[];
}

export interface Location {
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
  url?: string;
  logo?: Image;
  industry?: string;
  staffCountRange?: string;
}

export interface Experience {
  title?: string;
  company?: Company;
  employmentType?: string;
  workplaceType?: string;
  location?: string;
  description?: string;
  dates: DateRange;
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
  preferredName?: string;
  pronouns?: string;
  headline?: string;
  summary?: string;
  location?: Location;
  industry?: string;
  photo?: Image;
  backgroundImage?: Image;
  followerCount?: number;
  connectionCount?: number;
  openToWork?: boolean;
  hiring?: boolean;
  premium?: boolean;
  influencer?: boolean;
  verified?: boolean;
  supportedLocales: string[];
  defaultLocale?: string;
}

export type ProfileSource = 'voyager-dash' | 'voyager-profile-view' | 'public-page';

export interface ProfileMeta {
  requestedUrl: string;
  publicIdentifier: string;
  canonicalUrl: string;
  sources: ProfileSource[];
  cached: boolean;
  fetchedAt: string;
  durationMs: number;
  warnings: string[];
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

/** The uniform error envelope every failure uses. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface HealthSession {
  status: 'ok' | 'degraded';
  linkedinConfigured: boolean;
  sessionValid: boolean;
  code?: string;
  reason?: string;
  hint?: string;
  circuit?: { healthy: boolean; retryInSeconds?: number; reason?: string };
  publicFallbackEnabled: boolean;
  cache: { size: number; maxEntries: number; ttlSeconds: number; hits: number; misses: number };
}

/**
 * Voyager endpoint catalogue.
 *
 * These were recovered by watching what www.linkedin.com's own SPA calls while
 * a profile page renders. Two generations coexist:
 *
 *  - **Legacy** `/identity/profiles/{publicId}/...` — a single fat `profileView`
 *    document. Still served, but LinkedIn no longer populates every section for
 *    every account, so we treat it as a fallback.
 *  - **Dash** `/identity/dash/...` — the current generation. Generic collection
 *    endpoints narrowed by a `decorationId`, which is a server-registered
 *    projection ("recipe") describing exactly which fields come back. The
 *    trailing `-93` in a decorationId is a *version*: LinkedIn bumps it and
 *    retires old ones, which is the single most common reason a scraper breaks.
 *
 * Query-string grammar for dash endpoints:
 *   ?q=<selector>&<selector>=<value>&decorationId=<recipe>-<version>
 */

export const VOYAGER_BASE = 'https://www.linkedin.com/voyager/api';
export const LINKEDIN_ORIGIN = 'https://www.linkedin.com';

/** Recipes we depend on, kept in one place so a version bump is a one-line fix. */
export const DECORATIONS = {
  fullProfileWithEntities:
    'com.linkedin.voyager.dash.deco.identity.profile.FullProfileWithEntities-93',
  fullProfilePositionGroup:
    'com.linkedin.voyager.dash.deco.identity.profile.FullProfilePositionGroup-50',
} as const;

const enc = (s: string) => encodeURIComponent(s);

export const endpoints = {
  /** The signed-in member — used as a cheap session health check. */
  me: () => `${VOYAGER_BASE}/me`,

  /**
   * Primary source of truth. One call returns the profile plus positions,
   * educations, skills, certifications, languages, honors, projects,
   * publications, courses and volunteer entries, all flattened into `included`.
   */
  dashFullProfile: (publicId: string) =>
    `${VOYAGER_BASE}/identity/dash/profiles` +
    `?q=memberIdentity&memberIdentity=${enc(publicId)}` +
    `&decorationId=${DECORATIONS.fullProfileWithEntities}`,

  /**
   * Positions grouped by employer, in the order LinkedIn renders them.
   * The flat `Position` entities in `dashFullProfile` come back unordered, so
   * this call is what makes the experience array match the page.
   */
  dashPositionGroups: (profileUrnId: string) =>
    `${VOYAGER_BASE}/identity/dash/profilePositionGroups` +
    `?q=viewee&profileUrn=${enc(`urn:li:fsd_profile:${profileUrnId}`)}` +
    `&decorationId=${DECORATIONS.fullProfilePositionGroup}`,

  dashVolunteerExperiences: (profileUrnId: string) =>
    `${VOYAGER_BASE}/identity/dash/profileVolunteerExperiences` +
    `?q=viewee&profileUrn=${enc(`urn:li:fsd_profile:${profileUrnId}`)}`,

  /*
   * ── Retired ───────────────────────────────────────────────────────────
   * The whole legacy `/identity/profiles/{id}/*` family now answers
   * `410 Gone` — verified against a live session in August 2026. They are
   * kept defined, and reachable behind LINKEDIN_TRY_LEGACY_ENDPOINTS, in
   * case the retirement turns out to be partial or gets reversed; they are
   * not called by default, because two guaranteed-410 requests per profile
   * double the request footprint for no data.
   *
   * Finding replacements means watching a profile page render in DevTools
   * (Network -> Fetch/XHR, filter "voyager") and copying the current call.
   */

  /** RETIRED (410). Previous generation's monolithic profile document. */
  profileView: (publicId: string) =>
    `${VOYAGER_BASE}/identity/profiles/${enc(publicId)}/profileView`,

  /** RETIRED (410). Email / phone / websites / IM, subject to visibility. */
  contactInfo: (publicId: string) =>
    `${VOYAGER_BASE}/identity/profiles/${enc(publicId)}/profileContactInfo`,

  /** RETIRED (410). Endorsement counts per skill. */
  skillCategory: (publicId: string) =>
    `${VOYAGER_BASE}/identity/profiles/${enc(publicId)}/skillCategory`,

  /** Bare profile object; the cheapest way to resolve publicId -> profile URN. */
  profileBasic: (publicId: string) =>
    `${VOYAGER_BASE}/identity/profiles/${enc(publicId)}`,

  /** Logged-out HTML page, used by the public fallback parser. */
  publicProfilePage: (publicId: string) => `${LINKEDIN_ORIGIN}/in/${enc(publicId)}/`,
} as const;

/**
 * `$type` values, grouped by the section they feed. Both generations are listed
 * because a single response can mix them; order matters only for readability.
 */
export const ENTITY_TYPES = {
  profile: [
    'com.linkedin.voyager.dash.identity.profile.Profile',
    'com.linkedin.voyager.identity.profile.Profile',
  ],
  position: [
    'com.linkedin.voyager.dash.identity.profile.Position',
    'com.linkedin.voyager.identity.profile.Position',
  ],
  positionGroup: ['com.linkedin.voyager.dash.identity.profile.PositionGroup'],
  education: [
    'com.linkedin.voyager.dash.identity.profile.Education',
    'com.linkedin.voyager.identity.profile.Education',
  ],
  skill: [
    'com.linkedin.voyager.dash.identity.profile.Skill',
    'com.linkedin.voyager.identity.profile.Skill',
  ],
  certification: [
    'com.linkedin.voyager.dash.identity.profile.Certification',
    'com.linkedin.voyager.identity.profile.Certification',
  ],
  language: [
    'com.linkedin.voyager.dash.identity.profile.ProfileLanguage',
    'com.linkedin.voyager.identity.profile.Language',
  ],
  project: [
    'com.linkedin.voyager.dash.identity.profile.Project',
    'com.linkedin.voyager.identity.profile.Project',
  ],
  publication: [
    'com.linkedin.voyager.dash.identity.profile.Publication',
    'com.linkedin.voyager.identity.profile.Publication',
  ],
  honor: [
    'com.linkedin.voyager.dash.identity.profile.Honor',
    'com.linkedin.voyager.identity.profile.Honor',
  ],
  course: [
    'com.linkedin.voyager.dash.identity.profile.Course',
    'com.linkedin.voyager.identity.profile.Course',
  ],
  volunteer: [
    'com.linkedin.voyager.dash.identity.profile.VolunteerExperience',
    'com.linkedin.voyager.identity.profile.VolunteerExperience',
  ],
  organization: [
    'com.linkedin.voyager.dash.organization.Company',
    'com.linkedin.voyager.entities.shared.MiniCompany',
    'com.linkedin.voyager.organization.MiniCompany',
  ],
  school: [
    'com.linkedin.voyager.dash.organization.School',
    'com.linkedin.voyager.entities.shared.MiniSchool',
    'com.linkedin.voyager.organization.MiniSchool',
  ],
  miniProfile: ['com.linkedin.voyager.identity.shared.MiniProfile'],
  profilePositionGroupsInjection: [
    'com.linkedin.voyager.dash.deco.identity.profile.FullProfilePositionGroupsInjection',
  ],
} as const;

/**
 * Table-of-contents keys. In a dash response the root `data` object points at
 * collections via `*`-prefixed keys; the legacy `profileView` uses `*...View`
 * names. We try both so one code path covers both generations.
 */
export const TOC_KEYS = {
  profile: ['*profile'],
  positions: ['*positionView', '*profilePositions'],
  positionGroups: ['*positionGroupView', '*profilePositionGroups'],
  education: ['*educationView', '*profileEducations'],
  skills: ['*skillView', '*profileSkills'],
  certifications: ['*certificationView', '*profileCertifications'],
  languages: ['*languageView', '*profileLanguages'],
  projects: ['*projectView', '*profileProjects'],
  publications: ['*publicationView', '*profilePublications'],
  honors: ['*honorView', '*profileHonors'],
  courses: ['*courseView', '*profileCourses'],
  volunteer: ['*volunteerExperienceView', '*profileVolunteerExperiences'],
} as const;

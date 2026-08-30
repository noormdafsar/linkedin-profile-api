import { ENTITY_TYPES, TOC_KEYS } from '../linkedin/endpoints';
import type { NormalizedDb } from '../linkedin/normalized';
import type { LiEntity } from '../linkedin/types';
import type {
  Certification,
  Company,
  ContactInfo,
  Course,
  Education,
  Experience,
  Honor,
  Image,
  Language,
  Location,
  ProfileBasics,
  Project,
  Publication,
  Skill,
  Volunteer,
} from '../schema/profile';
import {
  bool,
  compactList,
  humaniseEnum,
  num,
  pick,
  pickStr,
  prune,
  richText,
  str,
  toDateRange,
  toImage,
  toPartialDate,
} from './primitives';
import { urnId } from '../util/url';

/**
 * Translation layer: LinkedIn's internal entity graph -> this API's schema.
 *
 * Every mapper is defensive on purpose. A LinkedIn response for a sparse
 * profile omits whole key families, and the dash/legacy generations spell the
 * same concept differently, so each field is read through a candidate-key list
 * and a missing section degrades to `[]` rather than throwing.
 */

/* ──────────────────────────────── profile ──────────────────────────────── */

/**
 * Find the member's own `Profile` entity.
 *
 * `included` also contains *other* people's mini-profiles (recommenders,
 * colleagues), so identity matters: prefer the entity the table of contents
 * points at, then the one whose `publicIdentifier` matches what was asked for,
 * and only then fall back to the first `Profile` carrying a `firstName`.
 */
export function findProfileEntity(db: NormalizedDb, publicId: string): LiEntity | undefined {
  const viaToc = db.byTocKeys(TOC_KEYS.profile)[0];
  if (viaToc && pickStr(viaToc, 'firstName')) return viaToc;

  const candidates = db.byType(ENTITY_TYPES.profile);

  const exact = candidates.find(
    (e) => pickStr(e, 'publicIdentifier')?.toLowerCase() === publicId.toLowerCase()
  );
  if (exact) return exact;

  // The member's own record is the one with an fsd_profile URN and a name.
  const owner = candidates.find(
    (e) => typeof e.entityUrn === 'string' && e.entityUrn.includes('fsd_profile:') && pickStr(e, 'firstName')
  );
  if (owner) return owner;

  return candidates.find((e) => pickStr(e, 'firstName')) ?? candidates[0];
}

export function mapProfile(
  db: NormalizedDb,
  entity: LiEntity | undefined,
  publicId: string
): ProfileBasics {
  const firstName = pickStr(entity, 'firstName');
  const lastName = pickStr(entity, 'lastName');
  const resolvedPublicId = pickStr(entity, 'publicIdentifier') ?? publicId;
  const profileUrn = str(entity?.entityUrn);

  const fullName = [firstName, lastName].filter(Boolean).join(' ') || undefined;

  const locales = pick(entity, 'supportedLocales');
  const supportedLocales = Array.isArray(locales)
    ? locales.map(localeToString).filter((v): v is string => Boolean(v))
    : [];

  return prune<ProfileBasics>({
    publicIdentifier: resolvedPublicId,
    profileUrl: `https://www.linkedin.com/in/${encodeURIComponent(resolvedPublicId)}/`,
    profileUrn,
    memberId: urnId(profileUrn),
    firstName,
    lastName,
    fullName,
    preferredName: pickStr(entity, 'preferredName', 'phoneticFirstName'),
    pronouns: mapPronouns(entity),
    headline: pickStr(entity, 'headline', 'occupation'),
    summary: richText(pick(entity, 'summary', 'about')),
    location: mapLocation(db, entity),
    industry: mapIndustry(db, entity),
    photo: mapProfilePhoto(db, entity),
    backgroundImage: mapBackgroundImage(entity),
    followerCount: num(pick(entity, 'followerCount', 'followersCount')),
    connectionCount: num(pick(entity, 'connectionsCount', 'connections')),
    openToWork: bool(pick(entity, 'openToWork')),
    hiring: bool(pick(entity, 'hiring')),
    premium: bool(pick(entity, 'premium', 'premiumSubscriber')),
    influencer: bool(pick(entity, 'influencer')),
    verified: bool(pick(entity, 'verified')),
    supportedLocales,
    defaultLocale: localeToString(pick(entity, 'defaultLocale')),
  });
}

function localeToString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const language = str(obj['language']);
    const country = str(obj['country']);
    if (language) return country ? `${language}_${country}` : language;
  }
  return undefined;
}

function mapPronouns(entity: LiEntity | undefined): string | undefined {
  const raw = pick(entity, 'pronoun', 'pronouns', 'standardizedPronoun');
  if (typeof raw === 'string') return humaniseEnum(raw);
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return (
      str(obj['customPronoun']) ??
      humaniseEnum(obj['standardizedPronoun']) ??
      humaniseEnum(obj['pronoun'])
    );
  }
  return undefined;
}

/**
 * Location lives in one of three places depending on the response generation:
 * a flat `locationName`, a nested `geoLocation` object, or a separate `Geo`
 * entity referenced by `*geo`.
 */
function mapLocation(db: NormalizedDb, entity: LiEntity | undefined): Location | undefined {
  if (!entity) return undefined;

  const geoEntity =
    db.follow(entity, '*geoLocation') ??
    db.follow(entity, '*profileGeoLocation') ??
    db.follow(entity, '*location');

  const nested = (pick(entity, 'geoLocation', 'location') ?? {}) as LiEntity;
  const geo = (db.follow(nested, '*geo') ?? geoEntity ?? nested) as LiEntity;

  const full =
    pickStr(entity, 'locationName', 'geoLocationName') ??
    pickStr(geo, 'defaultLocalizedName', 'localizedName', 'name') ??
    pickStr(nested, 'postalCode');

  const country =
    pickStr(entity, 'countryName') ??
    pickStr(db.follow(geo, '*country') ?? {}, 'defaultLocalizedName', 'name');

  const location = prune<Location>({
    full,
    city: pickStr(geo, 'city'),
    state: pickStr(geo, 'state', 'geographicArea'),
    country,
    countryCode: pickStr(entity, 'countryCode') ?? pickStr(nested, 'countryCode'),
    postalCode: pickStr(nested, 'postalCode') ?? pickStr(entity, 'postalCode'),
  });

  return Object.keys(location).length > 0 ? location : undefined;
}

function mapIndustry(db: NormalizedDb, entity: LiEntity | undefined): string | undefined {
  const direct = pickStr(entity, 'industryName');
  if (direct) return direct;
  const industry = db.follow(entity, '*industry') ?? db.follow(entity, '*industryUrn');
  return pickStr(industry, 'name', 'localizedName', 'defaultLocalizedName');
}

function mapProfilePhoto(db: NormalizedDb, entity: LiEntity | undefined): Image | undefined {
  if (!entity) return undefined;
  // Dash keeps the picture inline; legacy hangs it off a MiniProfile.
  const inline = toImage(pick(entity, 'profilePicture', 'picture', 'profilePictureOriginalImage'));
  if (inline) return inline;
  const mini = db.follow(entity, '*miniProfile');
  return toImage(pick(mini, 'picture'));
}

function mapBackgroundImage(entity: LiEntity | undefined): Image | undefined {
  return toImage(
    pick(entity, 'backgroundPicture', 'backgroundImage', 'backgroundCoverImage', 'backgroundPictureOriginalImage')
  );
}

/* ─────────────────────────────── experience ────────────────────────────── */

/**
 * LinkedIn groups consecutive roles at one employer into a `PositionGroup`.
 * Walking groups preserves the rendered order and the company association;
 * the flat `Position` scan is only a fallback for responses without groups.
 */
export function mapExperience(db: NormalizedDb): Experience[] {
  const groups = db.section(TOC_KEYS.positionGroups, ENTITY_TYPES.positionGroup);

  let positions = db.resolveThroughGroups(groups, [
    '*profilePositionInPositionGroup',
    '*positions',
    'positions',
  ]);

  if (positions.length === 0) {
    positions = db.section(TOC_KEYS.positions, ENTITY_TYPES.position);
  }

  return compactList(positions.map((position) => mapPosition(db, position)));
}

function mapPosition(db: NormalizedDb, position: LiEntity): Experience | undefined {
  const title = pickStr(position, 'title', 'name', 'positionTitle');
  const company = mapCompany(db, position);
  if (!title && !company) return undefined;

  // Some dash payloads carry an explicit `current` flag alongside the date
  // range; when present it beats inferring "current" from a missing end date.
  const explicitCurrent = bool(pick(position, 'current'));

  return prune<Experience>({
    title,
    company,
    employmentType: humaniseEnum(
      pick(position, 'employmentTypeUrn', 'employmentType', 'employmentStatus')
    )?.replace(/^Urn:li:fsd_employmenttype:/i, ''),
    workplaceType: mapWorkplaceType(db, position),
    location: pickStr(position, 'locationName', 'location', 'geoLocationName'),
    description: richText(pick(position, 'description')),
    dates: toDateRange(pick(position, 'dateRange', 'timePeriod'), explicitCurrent),
    skills: mapPositionSkills(db, position),
  }) as Experience;
}

function mapWorkplaceType(db: NormalizedDb, position: LiEntity): string | undefined {
  const direct = pickStr(position, 'workplaceType', 'locationType');
  if (direct) return humaniseEnum(direct);
  const resolved = db.follow(position, '*workplaceType');
  const name = pickStr(resolved, 'localizedName', 'name');
  if (name) return name;
  // Falls back to the raw URN tail, e.g. urn:li:fsd_workplaceType:2 -> "Remote".
  const urn = pickStr(position, 'workplaceTypeUrn');
  const map: Record<string, string> = { '1': 'On-site', '2': 'Remote', '3': 'Hybrid' };
  const id = urn ? urnId(urn) : undefined;
  return id ? map[id] : undefined;
}

function mapPositionSkills(db: NormalizedDb, position: LiEntity): string[] {
  const refs = pick(position, '*profileTopSkillsInPosition', '*skills');
  const entities = Array.isArray(refs) ? db.byIds(refs as string[]) : [];
  const names = entities
    .map((e) => pickStr(e, 'name', 'skillName') ?? richText(pick(e, 'title')))
    .filter((v): v is string => Boolean(v));

  if (names.length > 0) return names;

  // Occasionally inlined as a single "Skills: A · B · C" string.
  const inline = pickStr(position, 'skillsDescription');
  if (inline) {
    return inline
      .replace(/^skills:\s*/i, '')
      .split(/\s*·\s*|\s*,\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function mapCompany(db: NormalizedDb, position: LiEntity): Company | undefined {
  const entity = db.follow(position, '*company') ?? db.follow(position, '*miniCompany');
  const name =
    pickStr(position, 'companyName', 'company') ??
    pickStr(entity, 'name', 'localizedName', 'defaultLocalizedName');
  if (!name && !entity) return undefined;

  const urn = str(entity?.entityUrn) ?? pickStr(position, 'companyUrn');
  const id = urn ? urnId(urn) : undefined;
  const universalName = pickStr(entity, 'universalName', 'publicIdentifier');

  const company = prune<Company>({
    name,
    urn,
    url:
      pickStr(entity, 'url') ??
      (universalName
        ? `https://www.linkedin.com/company/${encodeURIComponent(universalName)}/`
        : id
          ? `https://www.linkedin.com/company/${encodeURIComponent(id)}/`
          : undefined),
    logo: toImage(pick(entity, 'logo', 'logoResolutionResult', 'image')),
    industry: pickStr(entity, 'industryName') ?? pickStr(db.follow(entity, '*industry'), 'name'),
    staffCountRange: mapStaffCountRange(pick(entity, 'staffCountRange')),
  });

  return Object.keys(company).length > 0 ? company : undefined;
}

function mapStaffCountRange(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const obj = value as Record<string, unknown>;
  const start = num(obj['start']);
  const end = num(obj['end']);
  if (start === undefined) return undefined;
  return end === undefined ? `${start}+` : `${start}-${end}`;
}

/* ──────────────────────────────── education ────────────────────────────── */

export function mapEducation(db: NormalizedDb): Education[] {
  const entries = db.section(TOC_KEYS.education, ENTITY_TYPES.education);

  return compactList(
    entries.map((entry) => {
      const school = db.follow(entry, '*school') ?? db.follow(entry, '*miniSchool');
      const name =
        pickStr(entry, 'schoolName', 'school') ??
        pickStr(school, 'name', 'localizedName', 'defaultLocalizedName');

      const universalName = pickStr(school, 'universalName', 'publicIdentifier');

      return prune<Education>({
        school: name,
        schoolUrn: str(school?.entityUrn) ?? pickStr(entry, 'schoolUrn'),
        schoolUrl:
          pickStr(school, 'url') ??
          (universalName
            ? `https://www.linkedin.com/school/${encodeURIComponent(universalName)}/`
            : undefined),
        schoolLogo: toImage(pick(school, 'logo', 'logoResolutionResult', 'image')),
        degree: pickStr(entry, 'degreeName', 'degree'),
        fieldOfStudy: pickStr(entry, 'fieldOfStudy'),
        grade: pickStr(entry, 'grade'),
        activities: richText(pick(entry, 'activities')),
        description: richText(pick(entry, 'description')),
        dates: toDateRange(pick(entry, 'dateRange', 'timePeriod')),
      });
    })
  );
}

/* ───────────────────────────────── skills ──────────────────────────────── */

export function mapSkills(db: NormalizedDb): Skill[] {
  const entries = db.section(TOC_KEYS.skills, ENTITY_TYPES.skill);
  const seen = new Set<string>();
  const skills: Skill[] = [];

  for (const entry of entries) {
    const name = pickStr(entry, 'name', 'skillName') ?? richText(pick(entry, 'title'));
    if (!name) continue;

    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    skills.push(
      prune<Skill>({
        name,
        endorsementCount: num(pick(entry, 'endorsementCount', 'endorsementCountNumber')),
        insights: mapSkillInsights(db, entry),
      }) as Skill
    );
  }

  return skills;
}

function mapSkillInsights(db: NormalizedDb, entry: LiEntity): string[] {
  const refs = pick(entry, '*insights', 'insights');
  const items = Array.isArray(refs)
    ? refs.every((r) => typeof r === 'string')
      ? db.byIds(refs as string[])
      : (refs as LiEntity[])
    : [];
  return items
    .map((item) => richText(pick(item, 'text', 'title', 'description')))
    .filter((v): v is string => Boolean(v));
}

/* ────────────────────────────── certifications ─────────────────────────── */

export function mapCertifications(db: NormalizedDb): Certification[] {
  const entries = db.section(TOC_KEYS.certifications, ENTITY_TYPES.certification);

  return compactList(
    entries.map((entry) => {
      const company = db.follow(entry, '*company') ?? db.follow(entry, '*authority');
      return prune<Certification>({
        name: pickStr(entry, 'name', 'title'),
        authority:
          pickStr(entry, 'authority', 'companyName') ??
          pickStr(company, 'name', 'localizedName'),
        authorityUrn: str(company?.entityUrn) ?? pickStr(entry, 'companyUrn'),
        authorityLogo: toImage(pick(company, 'logo', 'logoResolutionResult')),
        licenseNumber: pickStr(entry, 'licenseNumber', 'displaySource'),
        url: pickStr(entry, 'url'),
        dates: toDateRange(pick(entry, 'dateRange', 'timePeriod')),
      });
    })
  );
}

/* ──────────────────────────────── languages ────────────────────────────── */

export function mapLanguages(db: NormalizedDb): Language[] {
  const entries = db.section(TOC_KEYS.languages, ENTITY_TYPES.language);

  return compactList(
    entries.map((entry) =>
      prune<Language>({
        name: pickStr(entry, 'name', 'languageName'),
        proficiency: humaniseEnum(pick(entry, 'proficiency', 'proficiencyLevel')),
      })
    )
  );
}

/* ──────────────────────── projects / publications / etc ────────────────── */

export function mapProjects(db: NormalizedDb): Project[] {
  const entries = db.section(TOC_KEYS.projects, ENTITY_TYPES.project);

  return compactList(
    entries.map((entry) =>
      prune<Project>({
        name: pickStr(entry, 'title', 'name'),
        description: richText(pick(entry, 'description')),
        url: pickStr(entry, 'url'),
        dates: toDateRange(pick(entry, 'dateRange', 'timePeriod')),
      })
    )
  );
}

export function mapPublications(db: NormalizedDb): Publication[] {
  const entries = db.section(TOC_KEYS.publications, ENTITY_TYPES.publication);

  return compactList(
    entries.map((entry) =>
      prune<Publication>({
        name: pickStr(entry, 'name', 'title'),
        publisher: pickStr(entry, 'publisher'),
        description: richText(pick(entry, 'description')),
        url: pickStr(entry, 'url'),
        publishedOn: toPartialDate(
          pick(entry, 'publishedOn', 'date') ??
            (pick(entry, 'dateRange') as { start?: unknown } | undefined)?.start
        ),
      })
    )
  );
}

export function mapHonors(db: NormalizedDb): Honor[] {
  const entries = db.section(TOC_KEYS.honors, ENTITY_TYPES.honor);

  return compactList(
    entries.map((entry) =>
      prune<Honor>({
        title: pickStr(entry, 'title', 'name'),
        issuer: pickStr(entry, 'issuer'),
        description: richText(pick(entry, 'description')),
        issuedOn: toPartialDate(
          pick(entry, 'issuedOn', 'issueDate') ??
            (pick(entry, 'dateRange') as { start?: unknown } | undefined)?.start
        ),
      })
    )
  );
}

export function mapCourses(db: NormalizedDb): Course[] {
  const entries = db.section(TOC_KEYS.courses, ENTITY_TYPES.course);

  return compactList(
    entries.map((entry) =>
      prune<Course>({
        name: pickStr(entry, 'name', 'title'),
        number: pickStr(entry, 'number', 'courseNumber'),
      })
    )
  );
}

export function mapVolunteer(db: NormalizedDb): Volunteer[] {
  const entries = db.section(TOC_KEYS.volunteer, ENTITY_TYPES.volunteer);

  return compactList(
    entries.map((entry) => {
      const company = db.follow(entry, '*company');
      return prune<Volunteer>({
        role: pickStr(entry, 'role', 'title'),
        organization:
          pickStr(entry, 'companyName', 'organizationName') ??
          pickStr(company, 'name', 'localizedName'),
        cause: humaniseEnum(pick(entry, 'cause')),
        description: richText(pick(entry, 'description')),
        dates: toDateRange(pick(entry, 'dateRange', 'timePeriod')),
      });
    })
  );
}

/* ────────────────────────────── contact info ───────────────────────────── */

/**
 * `profileContactInfo` returns its payload directly on `data` rather than in
 * the entity graph, and every field is gated on the viewer's relationship to
 * the member — a 2nd-degree connection sees far less than a 1st.
 */
export function mapContactInfo(db: NormalizedDb): ContactInfo | undefined {
  const data = db.toc as Record<string, unknown>;

  const websites = Array.isArray(data['websites'])
    ? (data['websites'] as LiEntity[])
        .map((site) => {
          const url = pickStr(site, 'url');
          if (!url) return undefined;
          const type = pick(site, 'type') as Record<string, unknown> | undefined;
          const category = type
            ? Object.values(type).find((v) => v && typeof v === 'object')
            : undefined;
          const label =
            humaniseEnum((category as Record<string, unknown> | undefined)?.['category']) ??
            pickStr(site, 'label');
          return prune({ url, label });
        })
        .filter((v): v is NonNullable<typeof v> => Boolean(v))
    : [];

  const phoneNumbers = Array.isArray(data['phoneNumbers'])
    ? (data['phoneNumbers'] as LiEntity[])
        .map((phone) => {
          const number = pickStr(phone, 'number') ?? pickStr(pick(phone, 'phoneNumber') as LiEntity, 'number');
          if (!number) return undefined;
          return prune({ number, type: humaniseEnum(pick(phone, 'type')) });
        })
        .filter((v): v is NonNullable<typeof v> => Boolean(v))
    : [];

  const twitterHandles = Array.isArray(data['twitterHandles'])
    ? (data['twitterHandles'] as LiEntity[])
        .map((t) => pickStr(t, 'name', 'handle'))
        .filter((v): v is string => Boolean(v))
    : [];

  const instantMessengers = Array.isArray(data['ims'])
    ? (data['ims'] as LiEntity[])
        .map((im) => {
          const handle = pickStr(im, 'number', 'handle');
          if (!handle) return undefined;
          return prune({ handle, provider: humaniseEnum(pick(im, 'provider')) });
        })
        .filter((v): v is NonNullable<typeof v> => Boolean(v))
    : [];

  const contact = prune<ContactInfo>({
    emailAddress: str(data['emailAddress']),
    phoneNumbers,
    websites,
    twitterHandles,
    instantMessengers,
    birthDate: toPartialDate(data['birthDateOn'] ?? data['birthDate']),
    address: str(data['address']),
    connectedAt: toIsoFromEpoch(data['connectedAt']),
  });

  const hasAnything =
    contact.emailAddress ||
    contact.address ||
    contact.birthDate ||
    phoneNumbers.length > 0 ||
    websites.length > 0 ||
    twitterHandles.length > 0 ||
    instantMessengers.length > 0;

  return hasAnything ? contact : undefined;
}

function toIsoFromEpoch(value: unknown): string | undefined {
  const ms = num(value);
  if (ms === undefined || ms <= 0) return undefined;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

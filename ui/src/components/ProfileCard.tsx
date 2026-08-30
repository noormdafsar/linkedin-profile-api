import type { ReactNode } from 'react';
import type { DateRange, Image, ProfileResponse } from '../lib/types';
import { Badge, Field } from './ui';

/**
 * The rendered profile.
 *
 * Every block is conditional on data actually being present. The API omits a
 * field when LinkedIn did not expose it, so rendering an empty row would
 * misreport "not visible" as "blank" — the distinction this schema goes out of
 * its way to preserve.
 */
export function ProfileCard({ data }: { data: ProfileResponse }) {
  const { profile } = data;

  return (
    <div className="space-y-6">
      <IdentityHeader data={data} />

      {profile.summary && (
        <Block title="About">
          <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
            {profile.summary}
          </p>
        </Block>
      )}

      {data.experience.length > 0 && (
        <Block title="Experience" count={data.experience.length}>
          <ol className="space-y-6">
            {data.experience.map((role, index) => (
              <li key={index} className="flex gap-4">
                <Logo image={role.company?.logo} alt={role.company?.name ?? ''} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-900">{role.title ?? 'Role'}</p>
                  <p className="text-sm text-slate-600">
                    {role.company?.url ? (
                      <a
                        href={role.company.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="hover:text-brand-600 hover:underline"
                      >
                        {role.company.name}
                      </a>
                    ) : (
                      role.company?.name
                    )}
                    {role.employmentType && (
                      <span className="text-slate-400"> · {role.employmentType}</span>
                    )}
                  </p>
                  <DateLine dates={role.dates} />
                  {role.location && (
                    <p className="text-xs text-slate-500">
                      {role.location}
                      {role.workplaceType && ` · ${role.workplaceType}`}
                    </p>
                  )}
                  {role.description && (
                    <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-700">
                      {role.description}
                    </p>
                  )}
                  {role.skills.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {role.skills.map((skill) => (
                        <Badge key={skill} tone="brand">
                          {skill}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Block>
      )}

      {data.education.length > 0 && (
        <Block title="Education" count={data.education.length}>
          <ol className="space-y-6">
            {data.education.map((entry, index) => (
              <li key={index} className="flex gap-4">
                <Logo image={entry.schoolLogo} alt={entry.school ?? ''} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-900">{entry.school ?? 'School'}</p>
                  {(entry.degree || entry.fieldOfStudy) && (
                    <p className="text-sm text-slate-600">
                      {[entry.degree, entry.fieldOfStudy].filter(Boolean).join(', ')}
                    </p>
                  )}
                  <DateLine dates={entry.dates} />
                  {entry.grade && <p className="text-xs text-slate-500">Grade: {entry.grade}</p>}
                  {entry.activities && (
                    <p className="mt-1 text-sm text-slate-700">{entry.activities}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Block>
      )}

      {data.skills.length > 0 && (
        <Block title="Skills" count={data.skills.length}>
          <div className="flex flex-wrap gap-2">
            {data.skills.map((skill) => (
              <Badge key={skill.name} tone="plum">
                {skill.name}
                {skill.endorsementCount !== undefined && (
                  <span className="text-purple-500">· {skill.endorsementCount}</span>
                )}
              </Badge>
            ))}
          </div>
        </Block>
      )}

      {data.certifications.length > 0 && (
        <Block title="Certifications" count={data.certifications.length}>
          <ul className="space-y-4">
            {data.certifications.map((cert, index) => (
              <li key={index}>
                <p className="font-medium text-slate-900">
                  {cert.url ? (
                    <a
                      href={cert.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="hover:text-brand-600 hover:underline"
                    >
                      {cert.name}
                    </a>
                  ) : (
                    cert.name
                  )}
                </p>
                {cert.authority && <p className="text-sm text-slate-600">{cert.authority}</p>}
                <DateLine dates={cert.dates} />
              </li>
            ))}
          </ul>
        </Block>
      )}

      {data.languages.length > 0 && (
        <Block title="Languages" count={data.languages.length}>
          <ul className="space-y-2">
            {data.languages.map((language, index) => (
              <li key={index} className="flex items-baseline justify-between gap-4 text-sm">
                <span className="font-medium text-slate-900">{language.name}</span>
                <span className="text-slate-500">{language.proficiency}</span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      <ExtraSections data={data} />

      {data.contact && (
        <Block title="Contact">
          <dl className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" value={data.contact.emailAddress} />
            <Field label="Address" value={data.contact.address} />
            <Field
              label="Phone"
              value={data.contact.phoneNumbers.map((p) => p.number).join(', ') || undefined}
            />
            <Field
              label="Websites"
              value={
                data.contact.websites.length > 0
                  ? data.contact.websites.map((site) => (
                      <a
                        key={site.url}
                        href={site.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="mr-2 text-brand-600 hover:underline"
                      >
                        {site.label ?? site.url}
                      </a>
                    ))
                  : undefined
              }
            />
          </dl>
        </Block>
      )}
    </div>
  );
}

function IdentityHeader({ data }: { data: ProfileResponse }) {
  const { profile } = data;

  return (
    <div className="card overflow-hidden">
      {profile.backgroundImage ? (
        <img
          src={profile.backgroundImage.url}
          alt=""
          className="h-32 w-full object-cover sm:h-44"
          loading="lazy"
        />
      ) : (
        <div className="h-24 w-full bg-gradient-to-r from-brand-500 via-plum-500 to-flame-500 sm:h-32" />
      )}

      <div className="px-6 pb-6">
        <div className="-mt-12 flex items-end gap-4 sm:-mt-14">
          {profile.photo ? (
            <img
              src={profile.photo.url}
              alt={profile.fullName ?? 'Profile photo'}
              className="size-24 shrink-0 rounded-2xl border-4 border-white bg-white object-cover shadow-md sm:size-28"
              loading="lazy"
            />
          ) : (
            <div className="flex size-24 shrink-0 items-center justify-center rounded-2xl border-4 border-white bg-slate-200 text-2xl font-bold text-slate-500 shadow-md sm:size-28">
              {(profile.firstName ?? '?').charAt(0)}
            </div>
          )}
        </div>

        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-2xl font-bold tracking-tight text-slate-900">
              {profile.fullName ?? profile.publicIdentifier}
            </h3>
            {profile.pronouns && <span className="text-sm text-slate-500">({profile.pronouns})</span>}
            {profile.influencer && <Badge tone="flame">Influencer</Badge>}
            {profile.premium && <Badge tone="brand">Premium</Badge>}
            {profile.openToWork && <Badge tone="green">Open to work</Badge>}
          </div>

          {profile.headline && (
            <p className="mt-1.5 text-slate-700">{profile.headline}</p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
            {profile.location?.full && <span>{profile.location.full}</span>}
            {profile.industry && <span>· {profile.industry}</span>}
            {profile.followerCount !== undefined && (
              <span>· {profile.followerCount.toLocaleString()} followers</span>
            )}
            {profile.connectionCount !== undefined && (
              <span>· {profile.connectionCount.toLocaleString()} connections</span>
            )}
          </div>

          {profile.profileUrl && (
            <a
              href={profile.profileUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-3 inline-block font-mono text-xs text-brand-600 hover:underline"
            >
              {profile.profileUrl}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

/** Sections that are usually empty, folded into one block to avoid clutter. */
function ExtraSections({ data }: { data: ProfileResponse }) {
  const groups = [
    { title: 'Projects', items: data.projects.map((p) => p.name) },
    { title: 'Publications', items: data.publications.map((p) => p.name) },
    { title: 'Honors', items: data.honors.map((h) => h.title) },
    { title: 'Courses', items: data.courses.map((c) => c.name) },
    { title: 'Volunteering', items: data.volunteer.map((v) => v.role ?? v.organization) },
  ].filter((group) => group.items.length > 0);

  if (groups.length === 0) return null;

  return (
    <Block title="Also on this profile">
      <div className="grid gap-5 sm:grid-cols-2">
        {groups.map((group) => (
          <div key={group.title}>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {group.title}
            </p>
            <ul className="mt-2 space-y-1 text-sm text-slate-700">
              {group.items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Block>
  );
}

function Block({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="card p-6">
      <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-500">
        {title}
        {count !== undefined && (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
            {count}
          </span>
        )}
      </h3>
      {children}
    </section>
  );
}

function DateLine({ dates }: { dates: DateRange }) {
  if (!dates.text) return null;
  return <p className="mt-0.5 text-xs text-slate-500">{dates.text}</p>;
}

function Logo({ image, alt }: { image?: Image; alt: string }) {
  if (!image) {
    return (
      <div className="size-12 shrink-0 rounded-lg border border-slate-200 bg-slate-100" aria-hidden />
    );
  }
  return (
    <img
      src={image.url}
      alt={alt}
      className="size-12 shrink-0 rounded-lg border border-slate-200 bg-white object-contain"
      loading="lazy"
    />
  );
}

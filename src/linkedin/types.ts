/**
 * Minimal structural types for LinkedIn's internal ("Voyager") responses.
 *
 * Voyager replies in `application/vnd.linkedin.normalized+json+2.1`, which is a
 * *normalised graph*, not a nested document:
 *
 *   {
 *     "data":     { ... , "*elements": ["urn:li:fsd_profile:X", ...] },
 *     "included": [ { "$type": "...Profile",  "entityUrn": "urn:li:fsd_profile:X", ... },
 *                   { "$type": "...Position", "entityUrn": "urn:li:fsd_profilePosition:Y", ... } ]
 *   }
 *
 * Every entity is flattened into `included`, keyed by `entityUrn`. Relations
 * between entities are string URNs, conventionally stored under a key prefixed
 * with `*` (e.g. `"*profilePositionGroups"`). Resolving a profile therefore
 * means walking that graph, which is what `normalized.ts` does.
 */

export interface LiEntity {
  $type?: string;
  entityUrn?: string;
  [key: string]: unknown;
}

export interface LiResponse {
  data: LiEntity & {
    '*elements'?: string[];
    elements?: unknown[];
    [key: string]: unknown;
  };
  included?: LiEntity[];
  /** Present on error payloads. */
  status?: number;
  message?: string;
}

/** LinkedIn's responsive-image descriptor. */
export interface LiVectorImage {
  rootUrl?: string;
  artifacts?: Array<{
    width?: number;
    height?: number;
    fileIdentifyingUrlPathSegment?: string;
    expiresAt?: number;
  }>;
}

/** `{ start: {year, month, day}, end: {...} }` — parts are frequently absent. */
export interface LiDate {
  year?: number;
  month?: number;
  day?: number;
}

export interface LiDateRange {
  start?: LiDate | null;
  end?: LiDate | null;
}

export interface LiPaging {
  count?: number;
  start?: number;
  total?: number;
}

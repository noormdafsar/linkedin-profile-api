import type { LiEntity, LiResponse } from './types';

/**
 * Resolver for LinkedIn's `normalized+json+2.1` payloads.
 *
 * The wire format is a graph, not a tree: `included[]` holds every entity the
 * response touched, and relationships are string URNs. Two consequences drive
 * the design here:
 *
 *  1. **Order is not preserved by `included`.** LinkedIn returns entities in
 *     arbitrary order; the rendered order lives in the `*`-prefixed URN arrays.
 *     Reading `included` directly gives you someone's jobs shuffled. So we
 *     resolve *through* the table of contents whenever one exists, and only
 *     fall back to type-scanning when it does not.
 *  2. **Collections nest.** A ToC key often points at a `CollectionResponse`
 *     whose `*elements` holds the real URNs — sometimes two levels deep
 *     (position groups → positions). `resolveThroughGroups` walks that.
 */

const ELEMENT_KEYS = ['*elements', 'elements'] as const;
const COLLECTION_TYPE = 'com.linkedin.restli.common.CollectionResponse';

export class NormalizedDb {
  readonly toc: Record<string, unknown>;
  readonly entities: LiEntity[];
  private readonly byUrn = new Map<string, LiEntity>();

  constructor(response: LiResponse) {
    const included = Array.isArray(response.included) ? response.included : [];
    const data = (response.data ?? {}) as Record<string, unknown>;

    // Reorder `included` to match the root element ordering when the response
    // advertises one — everything downstream then inherits the correct order.
    let ordered = included;
    for (const key of ELEMENT_KEYS) {
      const urns = data[key];
      if (Array.isArray(urns) && urns.every((u) => typeof u === 'string')) {
        const urnList = urns as string[];
        const index = new Set(urnList);
        const head: LiEntity[] = [];
        for (const urn of urnList) {
          const match = included.find((e) => e.entityUrn === urn);
          if (match) head.push(match);
        }
        ordered = [...head, ...included.filter((e) => !e.entityUrn || !index.has(e.entityUrn))];
        break;
      }
    }

    this.entities = ordered;
    for (const entity of ordered) {
      if (typeof entity.entityUrn === 'string') this.byUrn.set(entity.entityUrn, entity);
    }

    const { included: _drop, ...toc } = data as Record<string, unknown> & { included?: unknown };
    this.toc = toc;
  }

  get size(): number {
    return this.entities.length;
  }

  byId(urn: string | undefined | null): LiEntity | undefined {
    if (!urn) return undefined;
    return this.byUrn.get(urn);
  }

  byIds(urns: readonly (string | undefined)[] | undefined): LiEntity[] {
    if (!Array.isArray(urns)) return [];
    return urns.map((u) => this.byId(u)).filter((e): e is LiEntity => Boolean(e));
  }

  /**
   * All entities whose `$type` matches. Fast and total, but **unordered** —
   * only use it when no table-of-contents path exists.
   */
  byType(types: readonly string[]): LiEntity[] {
    const wanted = new Set(types);
    return this.entities.filter((e) => typeof e.$type === 'string' && wanted.has(e.$type));
  }

  /** Root-level elements in the order LinkedIn returned them. */
  rootElements(): LiEntity[] {
    for (const key of ELEMENT_KEYS) {
      const value = this.toc[key];
      if (Array.isArray(value)) {
        if (value.every((v) => typeof v === 'string')) return this.byIds(value as string[]);
        return value.filter((v): v is LiEntity => typeof v === 'object' && v !== null);
      }
    }
    return [];
  }

  /**
   * Resolve a section through the table of contents.
   *
   * A ToC value is one of:
   *   - an array of URNs        → resolve each
   *   - a URN pointing at a collection wrapper → follow its `*elements`
   *   - a URN pointing at the entity itself    → return it alone
   */
  byTocKeys(keys: readonly string[]): LiEntity[] {
    const out: LiEntity[] = [];
    for (const key of keys) {
      const tocValue = this.toc[key];
      if (tocValue === undefined || tocValue === null) continue;

      if (Array.isArray(tocValue)) {
        out.push(...this.byIds(tocValue as string[]));
        continue;
      }
      if (typeof tocValue !== 'string') continue;

      const wrapper = this.byId(tocValue);
      if (!wrapper) continue;

      const nested = firstElementArray(wrapper);
      if (nested) out.push(...this.byIds(nested));
      else out.push(wrapper);
    }
    return dedupe(out);
  }

  /**
   * Section lookup with graceful degradation: ordered ToC path first, flat
   * type scan second. Returns `[]` rather than throwing so one missing section
   * never fails a whole profile.
   */
  section(tocKeys: readonly string[], types: readonly string[]): LiEntity[] {
    const viaToc = this.byTocKeys(tocKeys);
    if (viaToc.length > 0) return viaToc;
    return this.byType(types);
  }

  /**
   * Flatten a two-level collection (e.g. position *groups* → positions),
   * preserving the rendered order.
   *
   * @param groups        the group entities, already in order
   * @param childUrnKeys  keys on a group that hold child URNs or a child collection
   */
  resolveThroughGroups(groups: LiEntity[], childUrnKeys: readonly string[]): LiEntity[] {
    const out: LiEntity[] = [];
    for (const group of groups) {
      for (const key of childUrnKeys) {
        const value = group[key];
        if (Array.isArray(value)) {
          out.push(...this.byIds(value as string[]));
          break;
        }
        if (typeof value === 'string') {
          const wrapper = this.byId(value);
          if (!wrapper) continue;
          const nested = firstElementArray(wrapper);
          if (nested) out.push(...this.byIds(nested));
          else if (wrapper.$type !== COLLECTION_TYPE) out.push(wrapper);
          break;
        }
      }
    }
    return dedupe(out);
  }

  /**
   * Follow a `*someRelation` pointer on an entity to the entity it names.
   * Accepts the key with or without the leading `*`.
   */
  follow(entity: LiEntity | undefined, key: string): LiEntity | undefined {
    if (!entity) return undefined;
    const starred = key.startsWith('*') ? key : `*${key}`;
    const plain = key.startsWith('*') ? key.slice(1) : key;
    const ref = entity[starred] ?? entity[plain];
    if (typeof ref === 'string') return this.byId(ref);
    if (ref && typeof ref === 'object' && !Array.isArray(ref)) return ref as LiEntity;
    return undefined;
  }
}

function firstElementArray(entity: LiEntity): string[] | undefined {
  for (const key of ELEMENT_KEYS) {
    const value = entity[key];
    if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
      return value as string[];
    }
  }
  return undefined;
}

function dedupe(entities: LiEntity[]): LiEntity[] {
  const seen = new Set<string>();
  const out: LiEntity[] = [];
  for (const entity of entities) {
    const urn = typeof entity.entityUrn === 'string' ? entity.entityUrn : undefined;
    if (urn) {
      if (seen.has(urn)) continue;
      seen.add(urn);
    }
    out.push(entity);
  }
  return out;
}

export function buildDb(response: LiResponse): NormalizedDb {
  return new NormalizedDb(response);
}

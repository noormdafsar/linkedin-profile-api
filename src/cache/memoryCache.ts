/**
 * Tiny TTL + LRU cache. Deliberately in-process: the API is stateless
 * otherwise, and a single dyno's memory is enough to absorb the repeated
 * lookups that dominate demo traffic. Swap for Redis if you scale out.
 */
interface Entry<V> {
  value: V;
  expiresAt: number;
}

export class MemoryCache<V> {
  private readonly store = new Map<string, Entry<V>>();
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number
  ) {}

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      this.misses++;
      return undefined;
    }
    // Refresh recency for LRU eviction.
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits++;
    return entry.value;
  }

  set(key: string, value: V): void {
    if (this.ttlMs <= 0 || this.maxEntries <= 0) return;
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next();
      if (oldest.done) break;
      this.store.delete(oldest.value);
    }
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  /** Seconds remaining before `key` expires, or 0 when absent. */
  ttlFor(key: string): number {
    const entry = this.store.get(key);
    if (!entry) return 0;
    return Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000));
  }

  stats() {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      ttlSeconds: Math.round(this.ttlMs / 1000),
      hits: this.hits,
      misses: this.misses,
    };
  }
}

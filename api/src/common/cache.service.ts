import { Injectable } from '@nestjs/common';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

@Injectable()
export class BoundedCacheService {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly maxKeys = 100;
  private hits = 0;
  private misses = 0;

  get<T>(key: string): T | undefined {
    try {
      const entry = this.store.get(key);
      if (!entry) {
        this.misses += 1;
        return undefined;
      }
      if (Date.now() > entry.expiresAt) {
        this.store.delete(key);
        this.misses += 1;
        return undefined;
      }
      // Refresh LRU insertion order
      this.store.delete(key);
      this.store.set(key, entry);
      this.hits += 1;
      return entry.value as T;
    } catch {
      return undefined;
    }
  }

  set<T>(key: string, value: T, ttlMs = 60_000): void {
    try {
      if (this.store.has(key)) {
        this.store.delete(key);
      } else if (this.store.size >= this.maxKeys) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
      this.store.set(key, {
        value,
        expiresAt: Date.now() + ttlMs,
      });
    } catch {
      // Cache unavailability must never break business operations (Section 11.2)
    }
  }

  del(key: string): void {
    this.store.delete(key);
  }

  delByPrefix(prefix: string): void {
    for (const key of Array.from(this.store.keys())) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }

  clear(): void {
    this.store.clear();
  }

  stats() {
    return {
      size: this.store.size,
      maxKeys: this.maxKeys,
      hits: this.hits,
      misses: this.misses,
    };
  }
}

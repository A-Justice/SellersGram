import type { Listing } from "@/data/types";

/** Aligns with home `revalidate` so SSR HTML and hydration share one shuffle. */
export const HOME_FEED_SHUFFLE_WINDOW_MS = 120_000;

export function homeFeedShuffleSalt(now = Date.now()) {
  return `home:${Math.floor(now / HOME_FEED_SHUFFLE_WINDOW_MS)}`;
}

/** FNV-1a 32-bit — enough entropy for nearby time-bucket salts. */
function hashString(input: string) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let next = Math.imul(state ^ (state >>> 15), 1 | state);
    next ^= next + Math.imul(next ^ (next >>> 7), 61 | next);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function sellerKey(listing: Listing) {
  return listing.sellerId || listing.seller.id || listing.id;
}

/** Deterministic Fisher–Yates (same salt → same order). */
export function shuffleStable<T>(items: T[], salt: string): T[] {
  const result = [...items];
  const rand = mulberry32(hashString(salt));
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}

export function shuffleListingsStable(listings: Listing[], salt: string) {
  return shuffleStable(listings, salt);
}

/**
 * Round-robin across sellers so one vendor cannot dominate consecutive slots.
 * Within each seller, listing order is preserved (pass shuffled input for randomness).
 */
export function diversifyBySeller(listings: Listing[]) {
  if (listings.length < 2) return listings;

  const queues = new Map<string, Listing[]>();
  const sellerOrder: string[] = [];

  for (const listing of listings) {
    const key = sellerKey(listing);
    const queue = queues.get(key);
    if (queue) {
      queue.push(listing);
    } else {
      queues.set(key, [listing]);
      sellerOrder.push(key);
    }
  }

  if (sellerOrder.length < 2) return listings;

  const turns = shuffleStable(
    sellerOrder,
    `sellers:${listings.map((item) => item.id).join(",")}`,
  );

  const result: Listing[] = [];
  let remaining = listings.length;
  while (remaining > 0) {
    let progressed = false;
    for (const key of turns) {
      const queue = queues.get(key);
      if (!queue?.length) continue;
      result.push(queue.shift()!);
      remaining -= 1;
      progressed = true;
    }
    if (!progressed) break;
  }

  return result;
}

/** Random home order that also breaks runs of the same vendor. */
export function randomizeHomeListings(listings: Listing[], salt: string) {
  return diversifyBySeller(shuffleListingsStable(listings, salt));
}

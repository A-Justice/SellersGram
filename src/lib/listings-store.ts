"use client";

import {
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { SEED_LISTINGS } from "@/data/seed";
import type { Listing, ListingStatus, Seller } from "@/data/types";
import { db, auth } from "@/lib/firebase";
import { isOwnerUid } from "@/lib/owner";
import { notifyUser } from "@/lib/notifications-store";
import { embedDocuments, listingEmbedText } from "@/lib/embeddings";

function sellerIdOf(listing: Listing) {
  return listing.sellerId || listing.seller.id;
}

function sellerIdFromSnap(item: QueryDocumentSnapshot<DocumentData>) {
  const data = item.data();
  return String(data.sellerId || (data.seller as Seller | undefined)?.id || item.ref.parent.parent?.id || "");
}

function isFlatListingData(data: Record<string, unknown>) {
  return Boolean(data.title && data.status);
}

function listingRef(sellerId: string, listingId: string) {
  if (!db) throw new Error("Firebase is not connected.");
  return doc(db, "listings", sellerId, "ads", listingId);
}

function sellerFolderRef(sellerId: string) {
  if (!db) throw new Error("Firebase is not connected.");
  return doc(db, "listings", sellerId);
}

function toListing(id: string, data: Record<string, unknown>, sellerId?: string): Listing {
  const seller = (data.seller as Seller) || {
    id: String(data.sellerId || sellerId || ""),
    name: "Seller",
    phone: "",
    joinedYear: new Date().getFullYear(),
    rating: 0,
    reviewCount: 0,
    verified: false,
    city: "",
  };

  return {
    id,
    title: String(data.title || ""),
    description: String(data.description || ""),
    priceGhs: (data.priceGhs as number | null) ?? null,
    negotiable: Boolean(data.negotiable),
    contactForPrice: Boolean(data.contactForPrice),
    categoryId: String(data.categoryId || ""),
    subcategoryId: String(data.subcategoryId || ""),
    condition: data.condition === "new" ? "new" : "used",
    regionId: String(data.regionId || ""),
    city: String(data.city || ""),
    photoUrls: Array.isArray(data.photoUrls) ? (data.photoUrls as string[]) : [],
    videoUrl: data.videoUrl ? String(data.videoUrl) : null,
    attributes:
      data.attributes && typeof data.attributes === "object"
        ? Object.fromEntries(
            Object.entries(data.attributes as Record<string, unknown>)
              .filter(([, val]) => typeof val === "string" && val)
              .map(([key, val]) => [key, String(val)]),
          )
        : undefined,
    sellerId: String(data.sellerId || seller.id || sellerId || ""),
    seller,
    status: (data.status as ListingStatus) || "pending",
    rejectReason: data.rejectReason ? String(data.rejectReason) : undefined,
    boostedUntil: data.boostedUntil ? String(data.boostedUntil) : null,
    createdAt: String(data.createdAt || new Date().toISOString()),
    publishedAt: data.publishedAt ? String(data.publishedAt) : null,
    embedding: Array.isArray(data.embedding) ? (data.embedding as number[]) : undefined,
    embeddingSource: data.embeddingSource ? String(data.embeddingSource) : undefined,
    viewCount: typeof data.viewCount === "number" ? data.viewCount : 0,
    callInterestCount:
      typeof data.callInterestCount === "number" ? data.callInterestCount : 0,
  };
}

function embeddingRef(listingId: string) {
  if (!db) throw new Error("Firebase is not connected.");
  return doc(db, "listingEmbeddings", listingId);
}

function toDoc(listing: Listing) {
  return {
    listingId: listing.id,
    title: listing.title,
    description: listing.description,
    priceGhs: listing.priceGhs ?? null,
    negotiable: Boolean(listing.negotiable),
    contactForPrice: Boolean(listing.contactForPrice),
    categoryId: listing.categoryId,
    subcategoryId: listing.subcategoryId,
    condition: listing.condition,
    regionId: listing.regionId,
    city: listing.city,
    photoUrls: listing.photoUrls || [],
    videoUrl: listing.videoUrl || null,
    attributes:
      listing.attributes && Object.keys(listing.attributes).length
        ? listing.attributes
        : null,
    sellerId: sellerIdOf(listing),
    seller: listing.seller,
    status: listing.status,
    rejectReason: listing.rejectReason || null,
    boostedUntil: listing.boostedUntil ?? null,
    createdAt: listing.createdAt,
    publishedAt: listing.publishedAt ?? null,
    // Keep legacy counters readable for ranking; new increments go to stats/engagement.
    viewCount: listing.viewCount ?? 0,
    callInterestCount: listing.callInterestCount ?? 0,
    updatedAt: serverTimestamp(),
  };
}

async function writeListingEmbedding(
  listingId: string,
  sellerId: string,
  embedding: number[],
  embeddingSource: string,
) {
  await setDoc(
    embeddingRef(listingId),
    {
      listingId,
      sellerId,
      embedding,
      embeddingSource,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  // Best-effort: strip vectors off the ad doc so catalog snapshots stay small.
  try {
    await setDoc(
      listingRef(sellerId, listingId),
      { embedding: deleteField(), embeddingSource: deleteField() },
      { merge: true },
    );
  } catch {
    // ignore
  }
}

/** One-shot: does this seller have at least one live ad? */
export async function sellerHasLiveAd(sellerId: string): Promise<boolean> {
  if (!db || !sellerId) return false;
  try {
    const snap = await getDocs(
      query(
        collection(db, "listings", sellerId, "ads"),
        where("status", "==", "live"),
        limit(1),
      ),
    );
    return !snap.empty;
  } catch {
    return false;
  }
}

/** Realtime ads under one seller — for my-ads / seller profile / edit flows. */
export function subscribeSellerListings(
  sellerId: string,
  onChange: (listings: Listing[]) => void,
): Unsubscribe {
  if (!db || !sellerId) {
    onChange([]);
    return () => undefined;
  }
  return onSnapshot(collection(db, "listings", sellerId, "ads"), (snap) => {
    onChange(
      snap.docs.map((item) => toListing(item.id, item.data(), sellerId)),
    );
  });
}

/** Realtime single listing under a seller folder. */
export function subscribeListing(
  sellerId: string,
  listingId: string,
  onChange: (listing: Listing | null) => void,
): Unsubscribe {
  if (!db || !sellerId || !listingId) {
    onChange(null);
    return () => undefined;
  }
  return onSnapshot(listingRef(sellerId, listingId), (snap) => {
    if (!snap.exists()) {
      onChange(null);
      return;
    }
    onChange(toListing(snap.id, snap.data(), sellerId));
  });
}

async function ensureSellerFolder(listing: Listing) {
  const sellerId = sellerIdOf(listing);
  await setDoc(
    sellerFolderRef(sellerId),
    {
      sellerId,
      name: listing.seller.name,
      phone: listing.seller.phone || "",
      city: listing.seller.city || listing.city,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

let migrated = false;
let migrateInFlight: Promise<void> | null = null;

async function migrateFlatListings() {
  if (!db || migrated) return;
  if (migrateInFlight) return migrateInFlight;
  const firestore = db;

  migrateInFlight = (async () => {
    const top = await getDocs(collection(firestore, "listings"));
    let remaining = 0;
    for (const item of top.docs) {
      const data = item.data() as Record<string, unknown>;
      if (!isFlatListingData(data)) continue;
      const listing = toListing(item.id, data);
      const sellerId = sellerIdOf(listing);
      if (!sellerId) continue;
      try {
        await ensureSellerFolder(listing);
        await setDoc(listingRef(sellerId, listing.id), toDoc(listing), { merge: true });
        await deleteDoc(item.ref);
      } catch {
        remaining += 1;
      }
    }
    if (remaining === 0) migrated = true;
  })().finally(() => {
    migrateInFlight = null;
  });

  return migrateInFlight;
}

export async function fetchListings(): Promise<Listing[]> {
  if (!db) return [];
  const snap = await getDocs(collectionGroup(db, "ads"));
  return snap.docs.map((item) => toListing(item.id, item.data(), sellerIdFromSnap(item)));
}

/** Live (and optionally one specific) ads under a seller — for chat product references. */
export async function fetchSellerListingsForChat(
  sellerId: string,
  preferListingId?: string,
): Promise<Listing[]> {
  if (!db || !sellerId) return [];
  const snap = await getDocs(collection(db, "listings", sellerId, "ads"));
  const listings = snap.docs.map((item) => toListing(item.id, item.data(), sellerId));
  const preferred = preferListingId
    ? listings.find((item) => item.id === preferListingId)
    : undefined;
  const live = listings
    .filter((item) => item.status === "live" && item.id !== preferListingId)
    .sort(
      (a, b) =>
        new Date(b.publishedAt || b.createdAt).getTime() -
        new Date(a.publishedAt || a.createdAt).getTime(),
    );
  return preferred ? [preferred, ...live] : live;
}

export function subscribeListings(onChange: (listings: Listing[]) => void): Unsubscribe {
  if (!db) {
    onChange([]);
    return () => undefined;
  }

  const nested = new Map<string, Listing>();
  const flat = new Map<string, Listing>();

  const publish = () => {
    const merged = new Map(flat);
    for (const [id, listing] of nested) merged.set(id, listing);
    onChange([...merged.values()]);
  };

  const unsubNested = onSnapshot(collectionGroup(db, "ads"), (snap) => {
    nested.clear();
    for (const item of snap.docs) {
      nested.set(item.id, toListing(item.id, item.data(), sellerIdFromSnap(item)));
    }
    publish();
  });

  const unsubFlat = onSnapshot(collection(db, "listings"), (snap) => {
    flat.clear();
    for (const item of snap.docs) {
      const data = item.data() as Record<string, unknown>;
      if (!isFlatListingData(data)) continue;
      flat.set(item.id, toListing(item.id, data));
    }
    publish();
  });

  return () => {
    unsubNested();
    unsubFlat();
  };
}

async function withEmbedding(listing: Listing): Promise<Listing> {
  const source = listingEmbedText(listing);
  if (listing.embedding?.length && listing.embeddingSource === source) {
    return listing;
  }
  if (!db) return listing;
  try {
    const existing = await getDoc(embeddingRef(listing.id));
    if (existing.exists()) {
      const data = existing.data();
      const embedding = Array.isArray(data.embedding)
        ? (data.embedding as number[])
        : [];
      const embeddingSource = data.embeddingSource
        ? String(data.embeddingSource)
        : "";
      if (embedding.length && embeddingSource === source) {
        return { ...listing, embedding, embeddingSource };
      }
    }
    const result = await Promise.race([
      embedDocuments([source]),
      new Promise<number[][]>((resolve) => {
        setTimeout(() => resolve([]), 8000);
      }),
    ]);
    const embedding = result[0];
    if (!embedding?.length) return listing;
    await writeListingEmbedding(
      listing.id,
      sellerIdOf(listing),
      embedding,
      source,
    );
    return { ...listing, embedding, embeddingSource: source };
  } catch {
    return listing;
  }
}

export async function upsertListing(listing: Listing) {
  if (!db) throw new Error("Firebase is not connected.");
  const next = await withEmbedding(listing);
  const sellerId = sellerIdOf(next);
  await ensureSellerFolder(next);
  await setDoc(listingRef(sellerId, next.id), toDoc(next), { merge: true });
  return next;
}

const backfillStarted = new Set<string>();

/** Admin/seed only — do not call from the public feed subscription. */
export async function backfillMissingEmbeddings(listings: Listing[], uid?: string) {
  if (!db || !uid) return;
  const missing = listings.filter((listing) => {
    if (listing.embedding?.length) return false;
    if (backfillStarted.has(listing.id)) return false;
    return isOwnerUid(uid) || sellerIdOf(listing) === uid;
  });
  if (!missing.length) return;

  const batchItems = missing.slice(0, 16);
  for (const listing of batchItems) backfillStarted.add(listing.id);
  try {
    const sources = batchItems.map((listing) => listingEmbedText(listing));
    const embeddings = await embedDocuments(sources);
    await Promise.all(
      batchItems.map(async (listing, index) => {
        const embedding = embeddings[index];
        if (!embedding?.length) {
          backfillStarted.delete(listing.id);
          return;
        }
        await writeListingEmbedding(
          listing.id,
          sellerIdOf(listing),
          embedding,
          sources[index]!,
        );
      }),
    );
  } catch {
    for (const listing of batchItems) backfillStarted.delete(listing.id);
  }
}

/** Load embedding vectors for search (separate from catalog docs). */
export async function fetchListingEmbeddings(): Promise<
  Map<string, { embedding: number[]; embeddingSource?: string }>
> {
  const map = new Map<string, { embedding: number[]; embeddingSource?: string }>();
  if (!db) return map;
  try {
    const snap = await getDocs(collection(db, "listingEmbeddings"));
    for (const item of snap.docs) {
      const data = item.data();
      const embedding = Array.isArray(data.embedding)
        ? (data.embedding as number[])
        : [];
      if (!embedding.length) continue;
      map.set(item.id, {
        embedding,
        embeddingSource: data.embeddingSource
          ? String(data.embeddingSource)
          : undefined,
      });
    }
  } catch {
    // ignore
  }
  return map;
}

export async function setListingStatus(
  listings: Listing[],
  id: string,
  status: ListingStatus,
  extra: Partial<Listing> = {},
) {
  const current = listings.find((listing) => listing.id === id);
  if (!current) return;
  await upsertListing({
    ...current,
    ...extra,
    status,
    publishedAt:
      status === "live"
        ? extra.publishedAt || current.publishedAt || new Date().toISOString()
        : current.publishedAt,
  });

  if (status === "live") {
    const sellerId = current.sellerId || current.seller.id;
    await notifyUser({
      userId: sellerId,
      title: "Your ad is live",
      body: `${current.title} is now visible to buyers.`,
      href: `/listing/${current.id}`,
      type: "listing",
    });
  }

  if (status === "rejected" || status === "hidden") {
    const reason = String(extra.rejectReason || "").trim();
    if (reason) {
      const { sendAdminListingNotice } = await import("@/lib/chat-store");
      await sendAdminListingNotice({
        listing: { ...current, ...extra, status },
        action: status,
        reason,
      });
    }
  }
}

export async function boostListing(listings: Listing[], id: string, days: number) {
  const current = listings.find((listing) => listing.id === id);
  if (!current) return;
  const from =
    current.boostedUntil && new Date(current.boostedUntil) > new Date()
      ? new Date(current.boostedUntil)
      : new Date();
  from.setDate(from.getDate() + days);
  await upsertListing({ ...current, boostedUntil: from.toISOString() });
}

export async function endBoost(listings: Listing[], id: string) {
  const current = listings.find((listing) => listing.id === id);
  if (!current) return;
  await upsertListing({ ...current, boostedUntil: null });
}

export async function createListing(
  input: Omit<Listing, "id" | "status" | "boostedUntil" | "createdAt" | "publishedAt">,
) {
  const listing: Listing = {
    ...input,
    id: `ad-${Date.now()}`,
    sellerId: input.sellerId || input.seller.id,
    status: "pending",
    boostedUntil: null,
    createdAt: new Date().toISOString(),
    publishedAt: null,
  };
  await upsertListing(listing);
  return listing;
}

/** Seller updates (price, photos, condition, copy, place, etc.) — keeps status / boost. */
export async function updateListingDetails(
  listings: Listing[],
  id: string,
  patch: Partial<
    Pick<
      Listing,
      | "title"
      | "description"
      | "priceGhs"
      | "negotiable"
      | "contactForPrice"
      | "categoryId"
      | "subcategoryId"
      | "condition"
      | "regionId"
      | "city"
      | "photoUrls"
      | "videoUrl"
      | "attributes"
    >
  >,
) {
  const current = listings.find((listing) => listing.id === id);
  if (!current) throw new Error("Ad not found.");
  await upsertListing({ ...current, ...patch });
  return { ...current, ...patch };
}

export async function deleteListing(listing: Listing, idToken: string) {
  if (!db) throw new Error("Firebase is not connected.");

  const photos = await fetch("/api/uploads/delete", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      urls: listing.photoUrls,
      sellerId: sellerIdOf(listing),
    }),
  });
  if (!photos.ok) {
    const payload = (await photos.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error || "Could not delete photos.");
  }

  const threads = await getDocs(
    query(collection(db, "threads"), where("listingId", "==", listing.id)),
  );
  for (const thread of threads.docs) {
    const messages = await getDocs(collection(db, "threads", thread.id, "messages"));
    const refs = [...messages.docs.map((message) => message.ref), thread.ref];
    for (let i = 0; i < refs.length; i += 450) {
      const batch = writeBatch(db);
      for (const ref of refs.slice(i, i + 450)) batch.delete(ref);
      await batch.commit();
    }
  }

  const reports = await getDocs(
    query(collection(db, "reports"), where("listingId", "==", listing.id)),
  );
  if (!reports.empty) {
    const reportBatch = writeBatch(db);
    for (const report of reports.docs) reportBatch.delete(report.ref);
    await reportBatch.commit();
  }

  const sellerId = sellerIdOf(listing);
  await deleteDoc(listingRef(sellerId, listing.id));
  try {
    await deleteDoc(embeddingRef(listing.id));
  } catch {
    // Embedding doc may not exist.
  }
  try {
    await deleteDoc(doc(db, "listings", listing.id));
  } catch {
    // Already nested; leftover flat copy may not exist.
  }
}

export async function seedOwnerListings(user: {
  uid: string;
  name: string;
  phone: string;
}) {
  if (!db || !isOwnerUid(user.uid) || !auth?.currentUser) return;

  await migrateFlatListings();

  const ads = await getDocs(collectionGroup(db, "ads"));
  const mine = ads.docs.filter((item) => sellerIdFromSnap(item) === user.uid);
  const token = await auth.currentUser.getIdToken();
  const response = await fetch("/api/bootstrap-photos", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = (await response.json()) as {
    photos?: Record<string, string[]>;
    azure?: boolean;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error || "Could not prepare listing photos.");
  }

  const seller: Seller = {
    id: user.uid,
    name: user.name,
    phone: user.phone || "",
    joinedYear: new Date().getFullYear(),
    rating: 5,
    reviewCount: 0,
    verified: true,
    city: "Accra",
  };

  if (mine.length) {
    if (!payload.azure || !payload.photos) return;
    const batch = writeBatch(db);
    for (const item of mine) {
      const urls = payload.photos[item.id];
      if (!urls?.length) continue;
      const current = item.data().photoUrls as string[] | undefined;
      const stillRemote = current?.some((url) => url.includes("unsplash.com"));
      if (!stillRemote) continue;
      batch.set(item.ref, { photoUrls: urls, sellerId: user.uid, seller }, { merge: true });
    }
    await batch.commit();
    return;
  }

  const batch = writeBatch(db);
  batch.set(
    sellerFolderRef(user.uid),
    {
      sellerId: user.uid,
      name: user.name,
      phone: user.phone || "",
      city: "Accra",
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  const seeded: Listing[] = [];
  for (const listing of SEED_LISTINGS) {
    const next: Listing = {
      ...listing,
      photoUrls: payload.photos?.[listing.id] || listing.photoUrls,
      sellerId: user.uid,
      seller: { ...seller, city: listing.city },
    };
    seeded.push(next);
    batch.set(listingRef(user.uid, listing.id), toDoc(next));
  }
  await batch.commit();
  await backfillMissingEmbeddings(seeded, user.uid);
}

"use client";

import { useEffect, useState } from "react";
import type { Listing } from "@/data/types";
import { db } from "@/lib/firebase";
import { sortListings } from "@/lib/format";
import {
  subscribeListing,
  subscribeSellerListings,
} from "@/lib/listings-store";

/** Scoped realtime ads for one seller — does not open the marketplace catalog. */
export function useSellerListings(sellerId: string | undefined) {
  const [listings, setListings] = useState<Listing[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!sellerId || !db) {
      setListings([]);
      setReady(true);
      return;
    }
    setReady(false);
    return subscribeSellerListings(sellerId, (next) => {
      setListings(next);
      setReady(true);
    });
  }, [sellerId]);

  return {
    listings,
    live: sortListings(listings.filter((item) => item.status === "live")),
    ready,
  };
}

/** Scoped realtime single listing under a seller folder. */
export function useSellerListing(
  sellerId: string | undefined,
  listingId: string | undefined,
  initialListing?: Listing | null,
) {
  const [listing, setListing] = useState<Listing | null>(() =>
    initialListing?.id === listingId ? (initialListing ?? null) : null,
  );
  const [ready, setReady] = useState(Boolean(initialListing?.id === listingId));

  useEffect(() => {
    if (initialListing?.id === listingId) {
      setListing(initialListing ?? null);
    }
  }, [initialListing, listingId]);

  useEffect(() => {
    if (!sellerId || !listingId || !db) {
      if (!initialListing || initialListing.id !== listingId) {
        setListing(null);
      }
      setReady(true);
      return;
    }
    return subscribeListing(sellerId, listingId, (next) => {
      setListing(next);
      setReady(true);
    });
  }, [sellerId, listingId, initialListing]);

  return { listing, ready };
}

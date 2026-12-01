"use client";

import { useEffect } from "react";
import { useListingsContext } from "@/context/ListingsContext";

/** Shared catalog listings — acquires the lazy ListingsProvider subscription. */
export function useListings() {
  const { listings, live, ready, acquireCatalog } = useListingsContext();

  useEffect(() => acquireCatalog(), [acquireCatalog]);

  return { listings, live, ready };
}

export function bumpData() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("sg-data"));
}

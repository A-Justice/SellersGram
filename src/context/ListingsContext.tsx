"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Listing } from "@/data/types";
import { db } from "@/lib/firebase";
import { sortListings } from "@/lib/format";
import { subscribeListings } from "@/lib/listings-store";

type ListingsContextValue = {
  listings: Listing[];
  live: Listing[];
  ready: boolean;
  /** Start the shared catalog subscription; returns release for this consumer. */
  acquireCatalog: () => () => void;
};

const ListingsContext = createContext<ListingsContextValue | null>(null);

/**
 * One shared catalog subscription for the app.
 * Subscription starts only while at least one useListings() consumer is mounted.
 */
export function ListingsProvider({ children }: { children: ReactNode }) {
  const [listings, setListings] = useState<Listing[]>([]);
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState(false);
  const consumersRef = useRef(0);

  useEffect(() => {
    if (!active) {
      setReady(false);
      return;
    }
    if (!db) {
      setListings([]);
      setReady(true);
      return;
    }
    return subscribeListings((next) => {
      setListings(next);
      setReady(true);
    });
  }, [active]);

  const acquireCatalog = useCallback(() => {
    consumersRef.current += 1;
    setActive(true);
    return () => {
      consumersRef.current = Math.max(0, consumersRef.current - 1);
      if (consumersRef.current === 0) {
        setActive(false);
      }
    };
  }, []);

  const value = useMemo(
    () => ({
      listings,
      live: sortListings(listings.filter((item) => item.status === "live")),
      ready: active ? ready : false,
      acquireCatalog,
    }),
    [listings, ready, active, acquireCatalog],
  );

  return (
    <ListingsContext.Provider value={value}>{children}</ListingsContext.Provider>
  );
}

export function useListingsContext() {
  const ctx = useContext(ListingsContext);
  if (!ctx) {
    throw new Error("useListingsContext must be used within ListingsProvider");
  }
  return ctx;
}

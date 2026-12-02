"use client";

import { useEffect, useMemo, useState } from "react";
import {
  collection,
  onSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import type { ProtectOrder, ProtectOrderStatus } from "@/data/types";
import { db } from "@/lib/firebase";

function toOrder(id: string, data: Record<string, unknown>): ProtectOrder {
  return {
    id,
    listingId: String(data.listingId || ""),
    sellerId: String(data.sellerId || ""),
    buyerId: String(data.buyerId || ""),
    title: String(data.title || ""),
    photoUrl: String(data.photoUrl || ""),
    amountGhs: Number(data.amountGhs || 0),
    feeGhs: Number(data.feeGhs || 0),
    totalGhs: Number(data.totalGhs || 0),
    currency: "GHS",
    status: (data.status as ProtectOrderStatus) || "pending_payment",
    paystackReference: String(data.paystackReference || ""),
    paidAt: data.paidAt ? String(data.paidAt) : null,
    expiresAt: data.expiresAt ? String(data.expiresAt) : null,
    releasedAt: data.releasedAt ? String(data.releasedAt) : null,
    transferCode: data.transferCode ? String(data.transferCode) : null,
    transferStatus: data.transferStatus ? String(data.transferStatus) : null,
    lastError: data.lastError ? String(data.lastError) : null,
    createdAt: String(data.createdAt || new Date().toISOString()),
  };
}

export function useOrders(uid: string | undefined) {
  const [buying, setBuying] = useState<ProtectOrder[]>([]);
  const [selling, setSelling] = useState<ProtectOrder[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!uid || !db) {
      setBuying([]);
      setSelling([]);
      setReady(true);
      return;
    }

    setReady(false);
    const buyQ = query(
      collection(db, "orders"),
      where("buyerId", "==", uid),
      orderBy("createdAt", "desc"),
    );
    const sellQ = query(
      collection(db, "orders"),
      where("sellerId", "==", uid),
      orderBy("createdAt", "desc"),
    );

    let buyReady = false;
    let sellReady = false;
    const mark = () => {
      if (buyReady && sellReady) setReady(true);
    };

    const unsubBuy = onSnapshot(
      buyQ,
      (snap) => {
        setBuying(snap.docs.map((item) => toOrder(item.id, item.data())));
        buyReady = true;
        mark();
      },
      () => {
        setBuying([]);
        buyReady = true;
        mark();
      },
    );
    const unsubSell = onSnapshot(
      sellQ,
      (snap) => {
        setSelling(snap.docs.map((item) => toOrder(item.id, item.data())));
        sellReady = true;
        mark();
      },
      () => {
        setSelling([]);
        sellReady = true;
        mark();
      },
    );

    return () => {
      unsubBuy();
      unsubSell();
    };
  }, [uid]);

  const orders = useMemo(() => {
    const map = new Map<string, ProtectOrder>();
    for (const item of [...buying, ...selling]) map.set(item.id, item);
    return [...map.values()].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [buying, selling]);

  return { orders, buying, selling, ready };
}

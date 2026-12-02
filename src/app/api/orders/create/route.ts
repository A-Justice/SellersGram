import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import {
  clampProtectAmount,
  orderReference,
  protectFeeGhs,
  protectTotalGhs,
} from "@/lib/protect";
import { resolveAppUrl } from "@/lib/server/app-url";
import { adminDb, adminReady } from "@/lib/server/firebase-admin";
import {
  initializePaystackTransaction,
  isPaystackConfigured,
} from "@/lib/server/paystack";
import { requireUser } from "@/lib/server/require-user";

export const runtime = "nodejs";

async function loadListing(sellerId: string, listingId: string) {
  const db = adminDb();
  const nested = await db.doc(`listings/${sellerId}/ads/${listingId}`).get();
  if (nested.exists) return nested.data()!;
  const flat = await db.doc(`listings/${listingId}`).get();
  if (flat.exists) return flat.data()!;
  return null;
}

export async function POST(request: Request) {
  try {
    if (!isPaystackConfigured()) {
      return NextResponse.json({ error: "Paystack is not configured." }, { status: 501 });
    }
    if (!adminReady()) {
      return NextResponse.json({ error: "Server storage is not configured." }, { status: 501 });
    }

    const user = await requireUser(request);
    const body = (await request.json()) as {
      listingId?: string;
      sellerId?: string;
      amountGhs?: number;
    };

    const listingId = String(body.listingId || "").trim();
    const sellerId = String(body.sellerId || "").trim();
    const amount = clampProtectAmount(Number(body.amountGhs));

    if (!listingId || !sellerId || amount == null) {
      return NextResponse.json({ error: "Invalid Protect order." }, { status: 400 });
    }
    if (user.uid === sellerId) {
      return NextResponse.json(
        { error: "You cannot Protect your own ad." },
        { status: 400 },
      );
    }

    const listing = await loadListing(sellerId, listingId);
    if (!listing || String(listing.status) !== "live") {
      return NextResponse.json({ error: "Ad is not available." }, { status: 404 });
    }
    const listingSellerId = String(listing.sellerId || sellerId);
    if (listingSellerId !== sellerId) {
      return NextResponse.json({ error: "Seller mismatch." }, { status: 400 });
    }

    const feeGhs = protectFeeGhs(amount);
    const totalGhs = protectTotalGhs(amount);
    const db = adminDb();
    const orderRef = db.collection("orders").doc();
    const orderId = orderRef.id;
    const reference = orderReference(orderId);
    const createdAt = new Date().toISOString();
    const photoUrl = Array.isArray(listing.photoUrls)
      ? String(listing.photoUrls[0] || "")
      : "";
    const title = String(listing.title || "Listing");

    const callbackUrl = `${resolveAppUrl(request)}/orders/callback`;

    const paystack = await initializePaystackTransaction({
      amountGhs: totalGhs,
      email: user.email || `${user.uid}@vendorsgram.app`,
      reference,
      callbackUrl,
      metadata: {
        type: "protect_order",
        orderId,
        listingId,
        sellerId,
        buyerId: user.uid,
        amountGhs: amount,
        feeGhs,
        totalGhs,
      },
    });

    await orderRef.set({
      listingId,
      sellerId,
      buyerId: user.uid,
      title,
      photoUrl,
      amountGhs: amount,
      feeGhs,
      totalGhs,
      currency: "GHS",
      status: "pending_payment",
      paystackReference: reference,
      paidAt: null,
      expiresAt: null,
      releasedAt: null,
      redeemAttempts: 0,
      createdAt,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await db.doc(`payments/${reference}`).set({
      reference,
      type: "protect_order",
      orderId,
      buyerId: user.uid,
      sellerId,
      listingId,
      amountGhs: totalGhs,
      status: "pending",
      createdAt,
    });

    return NextResponse.json({
      orderId,
      authorizationUrl: paystack.authorization_url,
      reference: paystack.reference,
      amountGhs: amount,
      feeGhs,
      totalGhs,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start Protect.";
    const status = message === "Not signed in" ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

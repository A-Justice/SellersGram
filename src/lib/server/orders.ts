import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import type { ProtectOrder, ProtectOrderStatus } from "@/data/types";
import {
  isOrderReference,
  orderReference,
  PROTECT_HOLD_DAYS,
  protectFeeGhs,
  protectTotalGhs,
} from "@/lib/protect";
import { adminDb } from "@/lib/server/firebase-admin";
import { notifyUserAdmin } from "@/lib/server/notify-admin";
import {
  initiatePaystackTransfer,
  refundPaystackTransaction,
  verifyPaystackTransaction,
} from "@/lib/server/paystack";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_REDEEM_ATTEMPTS = 8;

function hashReleaseCode(code: string) {
  return createHash("sha256").update(code.trim().toUpperCase()).digest("hex");
}

export function generateReleaseCode() {
  const bytes = randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i += 1) {
    code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return code;
}

function codesMatch(a: string, bHash: string) {
  const left = Buffer.from(hashReleaseCode(a), "utf8");
  const right = Buffer.from(bHash, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function orderFromDoc(
  id: string,
  data: Record<string, unknown>,
): ProtectOrder {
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

export type FulfillOrderResult =
  | { ok: true; alreadyApplied: boolean; orderId: string; releaseCode?: string }
  | { ok: false; error: string; status: number };

/** Mark order held after successful Paystack charge (idempotent). */
export async function fulfillOrderFromReference(
  reference: string,
  options?: { expectedBuyerId?: string },
): Promise<FulfillOrderResult> {
  if (!isOrderReference(reference)) {
    return { ok: false, error: "Not a Protect payment.", status: 400 };
  }

  const payment = await verifyPaystackTransaction(reference);
  if (payment.status !== "success") {
    return { ok: false, error: "Payment was not completed.", status: 402 };
  }

  const metadata = payment.metadata || {};
  const orderId = String(metadata.orderId || "").trim();
  const buyerId = String(metadata.buyerId || "").trim();
  if (!orderId || !buyerId) {
    return { ok: false, error: "Invalid payment metadata.", status: 400 };
  }
  if (options?.expectedBuyerId && options.expectedBuyerId !== buyerId) {
    return {
      ok: false,
      error: "This payment belongs to another account.",
      status: 403,
    };
  }

  const db = adminDb();
  const orderRef = db.doc(`orders/${orderId}`);
  const secretRef = db.doc(`orderSecrets/${orderId}`);

  const existing = await orderRef.get();
  if (!existing.exists) {
    return { ok: false, error: "Order not found.", status: 404 };
  }
  const data = existing.data()!;
  if (data.status === "held" || data.status === "released") {
    const secret = await secretRef.get();
    return {
      ok: true,
      alreadyApplied: true,
      orderId,
      releaseCode:
        options?.expectedBuyerId === buyerId
          ? String(secret.data()?.releaseCode || "")
          : undefined,
    };
  }
  if (data.status !== "pending_payment") {
    return {
      ok: false,
      error: `Order cannot be fulfilled (status: ${data.status}).`,
      status: 409,
    };
  }

  const expectedPesewas = Math.round(Number(data.totalGhs) * 100);
  if (payment.amount !== expectedPesewas) {
    return {
      ok: false,
      error: "Payment amount does not match the order.",
      status: 400,
    };
  }

  const releaseCode = generateReleaseCode();
  const paidAt = new Date();
  const expiresAt = new Date(paidAt);
  expiresAt.setDate(expiresAt.getDate() + PROTECT_HOLD_DAYS);

  await secretRef.set({
    orderId,
    releaseCode,
    releaseCodeHash: hashReleaseCode(releaseCode),
    createdAt: paidAt.toISOString(),
  });

  await orderRef.set(
    {
      status: "held",
      releaseCodeHash: hashReleaseCode(releaseCode),
      paystackReference: reference,
      paidAt: paidAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.doc(`payments/${reference}`).set(
    {
      reference,
      type: "protect_order",
      orderId,
      buyerId,
      sellerId: data.sellerId,
      listingId: data.listingId,
      amountGhs: data.totalGhs,
      status: "success",
      paidAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await notifyUserAdmin({
    userId: String(data.sellerId),
    title: "Protect payment held",
    body: `A buyer paid for “${data.title}” with Protect. Redeem with their release code after you meet.`,
    href: "/orders",
    type: "system",
  });

  return {
    ok: true,
    alreadyApplied: false,
    orderId,
    releaseCode: options?.expectedBuyerId === buyerId ? releaseCode : undefined,
  };
}

export async function cancelHeldOrder(input: {
  orderId: string;
  buyerId: string;
}) {
  const db = adminDb();
  const orderRef = db.doc(`orders/${input.orderId}`);
  const snap = await orderRef.get();
  if (!snap.exists) throw Object.assign(new Error("Order not found."), { status: 404 });
  const data = snap.data()!;
  if (data.buyerId !== input.buyerId) {
    throw Object.assign(new Error("Not your order."), { status: 403 });
  }
  if (data.status !== "held") {
    throw Object.assign(new Error("Only held orders can be cancelled."), {
      status: 409,
    });
  }

  const reference = String(data.paystackReference || "");
  if (!reference) {
    throw Object.assign(new Error("Missing payment reference."), { status: 400 });
  }

  await refundPaystackTransaction({
    reference,
    merchantNote: "Buyer cancelled Protect order before redeem.",
  });

  await orderRef.set(
    {
      status: "refunded",
      refundedAt: new Date().toISOString(),
      updatedAt: FieldValue.serverTimestamp(),
      lastError: null,
    },
    { merge: true },
  );

  await notifyUserAdmin({
    userId: String(data.sellerId),
    title: "Protect order refunded",
    body: `The buyer cancelled Protect for “${data.title}”.`,
    href: "/orders",
    type: "system",
  });

  return orderFromDoc(input.orderId, { ...data, status: "refunded" });
}

export async function redeemHeldOrder(input: {
  orderId: string;
  sellerId: string;
  releaseCode: string;
}) {
  const db = adminDb();
  const orderRef = db.doc(`orders/${input.orderId}`);
  const snap = await orderRef.get();
  if (!snap.exists) throw Object.assign(new Error("Order not found."), { status: 404 });
  const data = snap.data()!;
  if (data.sellerId !== input.sellerId) {
    throw Object.assign(new Error("Not your order."), { status: 403 });
  }
  if (data.status !== "held") {
    throw Object.assign(new Error("Order is not available to redeem."), {
      status: 409,
    });
  }

  const attempts = Number(data.redeemAttempts || 0);
  if (attempts >= MAX_REDEEM_ATTEMPTS) {
    throw Object.assign(new Error("Too many redeem attempts. Contact support."), {
      status: 429,
    });
  }

  const secretSnap = await db.doc(`orderSecrets/${input.orderId}`).get();
  const hash =
    String(secretSnap.data()?.releaseCodeHash || data.releaseCodeHash || "");
  if (!hash || !codesMatch(input.releaseCode, hash)) {
    await orderRef.set(
      {
        redeemAttempts: attempts + 1,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    throw Object.assign(new Error("Incorrect release code."), { status: 400 });
  }

  const userSnap = await db.doc(`users/${input.sellerId}`).get();
  const payout = userSnap.data()?.payout as
    | { recipientCode?: string }
    | undefined;
  if (!payout?.recipientCode) {
    throw Object.assign(
      new Error("Add a payout method in Account before redeeming."),
      { status: 400 },
    );
  }

  const transferRef = `vg-payout-${input.orderId}`;
  const transfer = await initiatePaystackTransfer({
    amountGhs: Number(data.amountGhs),
    recipientCode: payout.recipientCode,
    reference: transferRef,
    reason: `Vendors Gram Protect · ${data.title}`.slice(0, 80),
  });

  const releasedAt = new Date().toISOString();
  await orderRef.set(
    {
      status: "released",
      releasedAt,
      transferCode: transfer.transferCode,
      transferStatus: transfer.status,
      transferReference: transfer.reference,
      redeemAttempts: attempts + 1,
      updatedAt: FieldValue.serverTimestamp(),
      lastError: null,
    },
    { merge: true },
  );

  await notifyUserAdmin({
    userId: String(data.buyerId),
    title: "Protect payout released",
    body: `The seller redeemed Protect for “${data.title}”.`,
    href: "/orders",
    type: "system",
  });

  return orderFromDoc(input.orderId, {
    ...data,
    status: "released",
    releasedAt,
    transferCode: transfer.transferCode,
    transferStatus: transfer.status,
  });
}

export async function expireHeldOrders() {
  const db = adminDb();
  const now = new Date().toISOString();
  const snap = await db
    .collection("orders")
    .where("status", "==", "held")
    .where("expiresAt", "<=", now)
    .limit(40)
    .get();

  let expired = 0;
  let failed = 0;

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const reference = String(data.paystackReference || "");
    try {
      if (reference) {
        await refundPaystackTransaction({
          reference,
          merchantNote: "Protect hold expired — auto refund.",
        });
      }
      await docSnap.ref.set(
        {
          status: "expired",
          refundedAt: new Date().toISOString(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      await notifyUserAdmin({
        userId: String(data.buyerId),
        title: "Protect hold expired",
        body: `Your Protect payment for “${data.title}” was refunded after 7 days.`,
        href: "/orders",
        type: "system",
      });
      await notifyUserAdmin({
        userId: String(data.sellerId),
        title: "Protect order expired",
        body: `Protect for “${data.title}” expired without redeem.`,
        href: "/orders",
        type: "system",
      });
      expired += 1;
    } catch (error) {
      failed += 1;
      console.error("expire order failed", docSnap.id, error);
      await docSnap.ref.set(
        {
          lastError:
            error instanceof Error ? error.message : "Expire/refund failed",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
  }

  return { scanned: snap.size, expired, failed };
}

export async function getOrderForUser(orderId: string, uid: string) {
  const db = adminDb();
  const snap = await db.doc(`orders/${orderId}`).get();
  if (!snap.exists) return null;
  const data = snap.data()!;
  if (data.buyerId !== uid && data.sellerId !== uid) return null;
  const order = orderFromDoc(orderId, data);
  if (order.buyerId === uid && order.status === "held") {
    const secret = await db.doc(`orderSecrets/${orderId}`).get();
    order.releaseCode = String(secret.data()?.releaseCode || "");
  }
  return order;
}

export { orderFromDoc, hashReleaseCode, protectFeeGhs, protectTotalGhs, orderReference };

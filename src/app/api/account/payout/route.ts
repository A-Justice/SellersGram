import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, adminReady } from "@/lib/server/firebase-admin";
import {
  createPaystackTransferRecipient,
  isPaystackConfigured,
  listPaystackGhanaBanks,
  resolvePaystackAccount,
} from "@/lib/server/paystack";
import { requireUser } from "@/lib/server/require-user";

export const runtime = "nodejs";

const MOMO_PROVIDERS: Record<string, string> = {
  mtn: "MTN",
  vod: "Vodafone",
  atl: "AirtelTigo",
};

export async function GET(request: Request) {
  try {
    if (!adminReady()) {
      return NextResponse.json({ error: "Server storage is not configured." }, { status: 501 });
    }
    const user = await requireUser(request);
    const snap = await adminDb().doc(`users/${user.uid}`).get();
    const payout = snap.data()?.payout || null;
    const banks = isPaystackConfigured() ? await listPaystackGhanaBanks().catch(() => []) : [];
    return NextResponse.json({
      payout,
      banks: banks.map((bank) => ({ name: bank.name, code: bank.code })),
      momoProviders: Object.entries(MOMO_PROVIDERS).map(([code, name]) => ({
        code,
        name,
      })),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load payout.";
    const status = message === "Not signed in" ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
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
      type?: "mobile_money" | "bank";
      accountNumber?: string;
      bankCode?: string;
      provider?: string;
      accountName?: string;
    };

    const type = body.type;
    const accountNumber = String(body.accountNumber || "").replace(/\s+/g, "");
    if (!type || !accountNumber) {
      return NextResponse.json({ error: "Payout details are required." }, { status: 400 });
    }

    let recipientCode = "";
    let accountName = String(body.accountName || "").trim() || "Seller";
    let bankCode = "";
    let provider: string | undefined;

    if (type === "mobile_money") {
      provider = String(body.provider || "").toLowerCase();
      if (!MOMO_PROVIDERS[provider]) {
        return NextResponse.json(
          { error: "Choose MTN, Vodafone, or AirtelTigo." },
          { status: 400 },
        );
      }
      // Paystack MoMo bank codes are typically the provider codes.
      bankCode = provider;
      const created = await createPaystackTransferRecipient({
        type: "mobile_money",
        name: accountName,
        accountNumber,
        bankCode,
      });
      recipientCode = created.recipientCode;
      accountName = created.accountName || accountName;
    } else {
      bankCode = String(body.bankCode || "").trim();
      if (!bankCode) {
        return NextResponse.json({ error: "Bank code is required." }, { status: 400 });
      }
      const resolved = await resolvePaystackAccount({ accountNumber, bankCode });
      accountName = resolved.accountName;
      const created = await createPaystackTransferRecipient({
        type: "ghipss",
        name: accountName,
        accountNumber: resolved.accountNumber,
        bankCode,
      });
      recipientCode = created.recipientCode;
    }

    const payout = {
      type,
      accountNumber,
      bankCode: type === "bank" ? bankCode : undefined,
      provider: type === "mobile_money" ? provider : undefined,
      accountName,
      recipientCode,
      updatedAt: new Date().toISOString(),
    };

    await adminDb().doc(`users/${user.uid}`).set(
      {
        payout,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return NextResponse.json({ ok: true, payout });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save payout.";
    const status = message === "Not signed in" ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

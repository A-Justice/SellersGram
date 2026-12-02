import { createHmac, timingSafeEqual } from "crypto";

const PAYSTACK_BASE = "https://api.paystack.co";

export function paystackSecretKey() {
  return process.env.PAYSTACK_SECRET_KEY || "";
}

export function isPaystackConfigured() {
  return Boolean(paystackSecretKey());
}

/** Verify Paystack `x-paystack-signature` over the raw request body. */
export function verifyPaystackWebhookSignature(rawBody: string, signature: string | null) {
  const secret = paystackSecretKey();
  if (!secret || !signature) return false;
  const hash = createHmac("sha512", secret).update(rawBody).digest("hex");
  try {
    const expected = Buffer.from(hash, "utf8");
    const received = Buffer.from(signature, "utf8");
    return expected.length === received.length && timingSafeEqual(expected, received);
  } catch {
    return false;
  }
}

type InitializeInput = {
  amountGhs: number;
  email: string;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, string | number>;
};

export async function initializePaystackTransaction(input: InitializeInput) {
  const secret = paystackSecretKey();
  if (!secret) throw new Error("Paystack is not configured.");

  const response = await fetch(`${PAYSTACK_BASE}/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: Math.round(input.amountGhs * 100),
      email: input.email,
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
      currency: "GHS",
      channels: ["card", "bank", "mobile_money", "ussd"],
    }),
  });

  const data = (await response.json()) as {
    status?: boolean;
    message?: string;
    data?: {
      authorization_url: string;
      access_code: string;
      reference: string;
    };
  };

  if (!response.ok || !data.status || !data.data?.authorization_url) {
    throw new Error(data.message || "Could not start Paystack payment.");
  }

  return data.data;
}

export type PaystackVerifyData = {
  status: string;
  reference: string;
  amount: number;
  currency: string;
  metadata?: Record<string, string | number>;
};

export async function verifyPaystackTransaction(reference: string) {
  const secret = paystackSecretKey();
  if (!secret) throw new Error("Paystack is not configured.");

  const response = await fetch(`${PAYSTACK_BASE}/transaction/verify/${reference}`, {
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
  });

  const data = (await response.json()) as {
    status?: boolean;
    message?: string;
    data?: PaystackVerifyData;
  };

  if (!response.ok || !data.status || !data.data) {
    throw new Error(data.message || "Could not verify Paystack payment.");
  }

  return data.data;
}

async function paystackJson<T>(path: string, init?: RequestInit): Promise<T> {
  const secret = paystackSecretKey();
  if (!secret) throw new Error("Paystack is not configured.");

  const response = await fetch(`${PAYSTACK_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  const data = (await response.json()) as T & {
    status?: boolean;
    message?: string;
  };

  if (!response.ok || data.status === false) {
    throw new Error(data.message || `Paystack request failed (${path}).`);
  }

  return data;
}

export async function refundPaystackTransaction(input: {
  reference: string;
  amountGhs?: number;
  merchantNote?: string;
}) {
  const body: Record<string, string | number> = {
    transaction: input.reference,
  };
  if (input.amountGhs != null) {
    body.amount = Math.round(input.amountGhs * 100);
  }
  if (input.merchantNote) body.merchant_note = input.merchantNote;

  return paystackJson<{
    status?: boolean;
    message?: string;
    data?: { status?: string; transaction?: { reference?: string } };
  }>("/refund", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function resolvePaystackAccount(input: {
  accountNumber: string;
  bankCode: string;
}) {
  const data = await paystackJson<{
    data?: { account_number?: string; account_name?: string; bank_id?: number };
  }>(
    `/bank/resolve?account_number=${encodeURIComponent(input.accountNumber)}&bank_code=${encodeURIComponent(input.bankCode)}`,
  );
  if (!data.data?.account_number || !data.data.account_name) {
    throw new Error("Could not resolve that account.");
  }
  return {
    accountNumber: data.data.account_number,
    accountName: data.data.account_name,
  };
}

export async function listPaystackGhanaBanks() {
  const data = await paystackJson<{
    data?: Array<{ name: string; code: string; type?: string; active?: boolean }>;
  }>("/bank?currency=GHS&country=ghana");
  return (data.data || []).filter((bank) => bank.active !== false);
}

export async function createPaystackTransferRecipient(input: {
  type: "mobile_money" | "ghipss";
  name: string;
  accountNumber: string;
  bankCode: string;
  currency?: string;
}) {
  const data = await paystackJson<{
    data?: { recipient_code?: string; details?: { account_name?: string } };
  }>("/transferrecipient", {
    method: "POST",
    body: JSON.stringify({
      type: input.type,
      name: input.name,
      account_number: input.accountNumber,
      bank_code: input.bankCode,
      currency: input.currency || "GHS",
    }),
  });
  if (!data.data?.recipient_code) {
    throw new Error("Could not create payout recipient.");
  }
  return {
    recipientCode: data.data.recipient_code,
    accountName: data.data.details?.account_name || input.name,
  };
}

export async function initiatePaystackTransfer(input: {
  amountGhs: number;
  recipientCode: string;
  reference: string;
  reason: string;
}) {
  const data = await paystackJson<{
    data?: {
      transfer_code?: string;
      status?: string;
      reference?: string;
    };
  }>("/transfer", {
    method: "POST",
    body: JSON.stringify({
      source: "balance",
      amount: Math.round(input.amountGhs * 100),
      recipient: input.recipientCode,
      reference: input.reference,
      reason: input.reason,
      currency: "GHS",
    }),
  });
  if (!data.data?.transfer_code) {
    throw new Error("Could not start seller payout.");
  }
  return {
    transferCode: data.data.transfer_code,
    status: data.data.status || "pending",
    reference: data.data.reference || input.reference,
  };
}

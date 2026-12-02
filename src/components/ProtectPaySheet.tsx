"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import type { Listing } from "@/data/types";
import { auth } from "@/lib/firebase";
import { formatGhs } from "@/lib/format";
import {
  clampProtectAmount,
  protectFeeGhs,
  protectTotalGhs,
} from "@/lib/protect";
import { userFacingError } from "@/lib/user-errors";

type Props = {
  listing: Listing;
  open: boolean;
  onClose: () => void;
};

export function ProtectPaySheet({ listing, open, onClose }: Props) {
  const { user } = useAuth();
  const router = useRouter();
  const sellerId = listing.sellerId || listing.seller.id;
  const listedPrice =
    listing.contactForPrice || listing.priceGhs == null
      ? ""
      : String(listing.priceGhs);
  const [amountInput, setAmountInput] = useState(listedPrice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const amount = useMemo(
    () => clampProtectAmount(Number(amountInput)),
    [amountInput],
  );
  const fee = amount != null ? protectFeeGhs(amount) : null;
  const total = amount != null ? protectTotalGhs(amount) : null;

  if (!open) return null;

  async function startPay() {
    setError("");
    if (!user) {
      router.push(`/login?next=/listing/${listing.id}`);
      return;
    }
    if (amount == null || fee == null || total == null) {
      setError("Enter a valid amount (GHS 1–100,000).");
      return;
    }
    setBusy(true);
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) throw new Error("Sign in again to use Protect.");
      const response = await fetch("/api/orders/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          listingId: listing.id,
          sellerId,
          amountGhs: amount,
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        authorizationUrl?: string;
      };
      if (!response.ok || !data.authorizationUrl) {
        throw new Error(data.error || "Could not start Protect payment.");
      }
      window.location.href = data.authorizationUrl;
    } catch (err) {
      setError(
        userFacingError(err, "Could not start Protect. Try again in a moment."),
      );
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-ink/45 p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="protect-sheet-title"
        className="w-full max-w-md rounded-[28px] bg-paper p-5 shadow-[0_24px_60px_rgba(20,17,14,0.28)] sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">
              Protect
            </p>
            <h2
              id="protect-sheet-title"
              className="mt-1 font-display text-2xl tracking-tight"
            >
              Safer pay
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-full p-2 text-muted hover:bg-canvas hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-muted">
          Pay now; we hold the money until you meet. Share your release code
          with the seller only after you check the item. Chat and meetup still
          work the usual way.
        </p>

        <label className="mt-5 block text-sm font-medium text-ink">
          Amount (GHS)
          <input
            type="number"
            min={1}
            step="0.01"
            inputMode="decimal"
            value={amountInput}
            onChange={(event) => setAmountInput(event.target.value)}
            className="mt-1.5 h-11 w-full rounded-2xl bg-canvas px-3 text-sm outline-none ring-1 ring-transparent focus:ring-accent/40"
            placeholder={
              listing.contactForPrice ? "Agreed price" : "Listing price"
            }
          />
        </label>

        {amount != null && fee != null && total != null ? (
          <dl className="mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Item</dt>
              <dd>{formatGhs(amount)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Protect fee</dt>
              <dd>{formatGhs(fee)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-line pt-2 font-medium">
              <dt>You pay</dt>
              <dd>{formatGhs(total)}</dd>
            </div>
          </dl>
        ) : null}

        {error ? <p className="mt-3 text-sm text-red-700">{error}</p> : null}

        <button
          type="button"
          disabled={busy}
          onClick={() => void startPay()}
          className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-full bg-ink text-sm font-medium text-paper hover:bg-accent disabled:opacity-60"
        >
          {busy ? "Opening Paystack…" : "Continue to Paystack"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="mt-2 inline-flex h-10 w-full items-center justify-center rounded-full text-sm text-muted hover:bg-canvas hover:text-ink"
        >
          Prefer chat or meetup only
        </button>
      </div>
    </div>
  );
}

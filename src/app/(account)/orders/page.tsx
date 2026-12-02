"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AccountPageTitle } from "@/components/AccountShell";
import { PageSkeleton } from "@/components/PageSkeleton";
import { RemoteImage } from "@/components/RemoteImage";
import { useAuth } from "@/context/AuthContext";
import type { ProtectOrder } from "@/data/types";
import { auth } from "@/lib/firebase";
import { formatGhs } from "@/lib/format";
import { useOrders } from "@/lib/use-orders";
import { userFacingError } from "@/lib/user-errors";

function statusLabel(status: ProtectOrder["status"]) {
  if (status === "pending_payment") return "Awaiting payment";
  if (status === "held") return "Held";
  if (status === "released") return "Paid out";
  if (status === "refunded") return "Refunded";
  if (status === "expired") return "Expired";
  return status;
}

function OrderCard({
  order,
  role,
}: {
  order: ProtectOrder;
  role: "buyer" | "seller";
}) {
  const [code, setCode] = useState(order.releaseCode || "");
  const [redeemInput, setRedeemInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (role !== "buyer" || order.status !== "held" || code) return;
    let cancelled = false;
    async function loadCode() {
      try {
        const token = await auth?.currentUser?.getIdToken();
        if (!token) return;
        const response = await fetch(`/api/orders/${order.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await response.json()) as {
          order?: ProtectOrder;
        };
        if (!cancelled && data.order?.releaseCode) {
          setCode(data.order.releaseCode);
        }
      } catch {
        // ignore
      }
    }
    void loadCode();
    return () => {
      cancelled = true;
    };
  }, [role, order.id, order.status, code]);

  async function cancelOrder() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) throw new Error("Sign in again.");
      const response = await fetch(`/api/orders/${order.id}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Cancel failed.");
      setMessage("Refund started. Money returns to your payment method.");
    } catch (err) {
      setError(userFacingError(err, "Could not cancel this order."));
    } finally {
      setBusy(false);
    }
  }

  async function redeemOrder() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) throw new Error("Sign in again.");
      const response = await fetch(`/api/orders/${order.id}/redeem`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ releaseCode: redeemInput }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Redeem failed.");
      setMessage("Payout sent to your saved method.");
      setRedeemInput("");
    } catch (err) {
      setError(userFacingError(err, "Could not redeem this order."));
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setMessage("Release code copied.");
    } catch {
      setMessage(code);
    }
  }

  return (
    <li className="rounded-[24px] bg-paper p-4 shadow-[0_0_0_1px_var(--color-line)] sm:p-5">
      <div className="flex gap-3">
        <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-line">
          <RemoteImage
            src={order.photoUrl || ""}
            alt=""
            className="object-cover"
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate font-display text-lg">{order.title}</p>
            <span className="rounded-full bg-canvas px-2 py-0.5 text-[11px] font-semibold text-muted">
              {statusLabel(order.status)}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted">
            {formatGhs(order.amountGhs)} item · {formatGhs(order.feeGhs)} fee ·{" "}
            {role === "buyer" ? "You paid" : "You receive"}{" "}
            {formatGhs(role === "buyer" ? order.totalGhs : order.amountGhs)}
          </p>
          <Link
            href={`/listing/${order.listingId}`}
            className="mt-1 inline-block text-xs font-medium text-accent"
          >
            View ad
          </Link>
        </div>
      </div>

      {role === "buyer" && order.status === "held" ? (
        <div className="mt-4 space-y-2 rounded-2xl bg-canvas/80 p-3">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
            Release code
          </p>
          <p className="font-mono text-xl tracking-[0.2em] text-ink">
            {code || "Loading…"}
          </p>
          <p className="text-xs text-muted">
            Share only after you inspect the item. Seller needs this to get paid.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!code || busy}
              onClick={() => void copyCode()}
              className="inline-flex h-9 items-center rounded-full bg-ink px-3 text-xs font-semibold text-paper disabled:opacity-50"
            >
              Copy code
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void cancelOrder()}
              className="inline-flex h-9 items-center rounded-full bg-paper px-3 text-xs font-semibold text-red-700 shadow-[0_0_0_1px_rgba(185,28,28,0.25)]"
            >
              Cancel & refund
            </button>
          </div>
        </div>
      ) : null}

      {role === "seller" && order.status === "held" ? (
        <div className="mt-4 space-y-2 rounded-2xl bg-canvas/80 p-3">
          <p className="text-xs text-muted">
            Ask the buyer for their release code after they check the item.{" "}
            <Link href="/account" className="font-medium text-accent">
              Payout method
            </Link>
          </p>
          <input
            value={redeemInput}
            onChange={(event) => setRedeemInput(event.target.value.toUpperCase())}
            placeholder="Release code"
            className="h-10 w-full rounded-2xl bg-paper px-3 font-mono text-sm tracking-widest outline-none"
          />
          <button
            type="button"
            disabled={busy || redeemInput.trim().length < 6}
            onClick={() => void redeemOrder()}
            className="inline-flex h-9 items-center rounded-full bg-accent px-3 text-xs font-semibold text-paper disabled:opacity-50"
          >
            Redeem payout
          </button>
        </div>
      ) : null}

      {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
      {message ? <p className="mt-2 text-sm text-accent-dark">{message}</p> : null}
    </li>
  );
}

export default function OrdersPage() {
  const { user, loading } = useAuth();
  const { buying, selling, ready, error: loadError } = useOrders(user?.uid);
  const [tab, setTab] = useState<"buying" | "selling">("buying");

  if (loading || !user) return <PageSkeleton />;
  if (!ready) return <PageSkeleton />;

  const list = tab === "buying" ? buying : selling;

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-lg space-y-6 px-1 pb-28 pt-1 sm:px-2 lg:px-0 lg:pb-10">
          <AccountPageTitle
            title="Orders"
            subtitle={
              <p className="text-sm text-muted">
                Track Protect payments, release codes, and payouts. Chat and
                meetup still work without this.
              </p>
            }
          />

          <div className="flex gap-2">
            {(
              [
                ["buying", "Buying"],
                ["selling", "Selling"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={`h-9 rounded-full px-4 text-xs font-semibold ${
                  tab === value
                    ? "bg-ink text-paper"
                    : "bg-paper text-muted shadow-[0_0_0_1px_var(--color-line)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {loadError ? (
            <p className="rounded-[24px] bg-paper p-6 text-sm text-red-700 shadow-[0_0_0_1px_var(--color-line)]">
              {loadError}
            </p>
          ) : null}

          {list.length === 0 ? (
            <p className="rounded-[24px] bg-paper p-6 text-sm text-muted shadow-[0_0_0_1px_var(--color-line)]">
              No Protect orders yet. On any live ad you can choose{" "}
              <span className="font-medium text-ink">Safer pay · Protect</span>{" "}
              — optional, under Chat. After Paystack, wait for “Protect active”
              then open this page again.
            </p>
          ) : (
            <ul className="space-y-3">
              {list.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  role={tab === "buying" ? "buyer" : "seller"}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { auth } from "@/lib/firebase";

function OrdersCallback() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const reference =
    searchParams.get("reference") || searchParams.get("trxref") || "";
  const [state, setState] = useState<"verifying" | "success" | "error">(
    "verifying",
  );
  const [message, setMessage] = useState("Confirming your Protect payment…");
  const [releaseCode, setReleaseCode] = useState("");

  useEffect(() => {
    if (!reference) {
      setState("error");
      setMessage("Missing payment reference.");
      return;
    }
    if (authLoading) return;
    if (!user) {
      setState("error");
      setMessage("Sign in again to finish Protect.");
      return;
    }

    let cancelled = false;

    async function verify() {
      try {
        const token = await auth?.currentUser?.getIdToken();
        if (!token) throw new Error("Sign in again to finish Protect.");

        const response = await fetch("/api/orders/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ reference }),
        });
        const data = (await response.json()) as {
          error?: string;
          success?: boolean;
          releaseCode?: string | null;
        };
        if (!response.ok) throw new Error(data.error || "Verification failed.");

        if (cancelled) return;
        setState("success");
        setReleaseCode(data.releaseCode || "");
        setMessage(
          "Payment held. Share your release code only after you check the item.",
        );
        window.setTimeout(() => router.replace("/orders"), 2200);
      } catch (error) {
        if (cancelled) return;
        setState("error");
        setMessage(
          error instanceof Error ? error.message : "Verification failed.",
        );
      }
    }

    void verify();
    return () => {
      cancelled = true;
    };
  }, [reference, router, authLoading, user]);

  return (
    <div className="mx-auto max-w-lg space-y-4 py-16 text-center">
      <h1 className="font-display text-3xl tracking-tight">
        {state === "success"
          ? "Protect active"
          : state === "error"
            ? "Protect failed"
            : "Almost there"}
      </h1>
      <p className="text-sm text-muted">{message}</p>
      {state === "success" && releaseCode ? (
        <p className="font-mono text-2xl tracking-[0.2em] text-ink">{releaseCode}</p>
      ) : null}
      {state === "error" ? (
        <div className="flex justify-center gap-4 pt-2 text-sm">
          <Link href="/orders" className="font-medium text-accent">
            Orders
          </Link>
          <Link href="/" className="text-muted">
            Home
          </Link>
        </div>
      ) : null}
    </div>
  );
}

export default function OrdersCallbackPage() {
  return (
    <Suspense fallback={<p className="py-16 text-center text-muted">Loading…</p>}>
      <OrdersCallback />
    </Suspense>
  );
}

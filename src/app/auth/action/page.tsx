"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { applyActionCode } from "firebase/auth";
import { useAuth } from "@/context/AuthContext";
import { auth } from "@/lib/firebase";
import { authErrorMessage } from "@/lib/auth-errors";

/**
 * Branded Firebase email-action handler (verify email, etc.).
 * Set Authentication → Templates → Action URL to:
 *   https://<your-host>/auth/action
 */
function AuthActionInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { refreshEmailVerification, user, loading } = useAuth();
  const mode = params.get("mode");
  const oobCode = params.get("oobCode");
  const continueUrl = params.get("continueUrl");

  const [state, setState] = useState<"working" | "success" | "error">("working");
  const [message, setMessage] = useState("Confirming your email…");

  useEffect(() => {
    if (!oobCode) {
      setState("error");
      setMessage("This confirmation link is missing details. Request a new email from login.");
      return;
    }
    if (mode && mode !== "verifyEmail") {
      setState("error");
      setMessage("This link type is not supported here. Open it from the email again or contact support.");
      return;
    }
    if (!auth) {
      setState("error");
      setMessage("Firebase is not connected.");
      return;
    }

    let cancelled = false;

    async function run() {
      try {
        await applyActionCode(auth!, oobCode!);
        if (cancelled) return;

        // If still signed in on this device, refresh the session flag.
        if (auth?.currentUser) {
          await refreshEmailVerification().catch(() => false);
        }

        setState("success");
        setMessage("Your email is confirmed. Welcome to Vendors Gram.");
        const target =
          continueUrl && continueUrl.startsWith("http")
            ? continueUrl
            : "/";
        window.setTimeout(() => {
          if (cancelled) return;
          if (target.startsWith("http")) {
            window.location.replace(target);
          } else {
            router.replace(target);
          }
        }, 1400);
      } catch (error) {
        if (cancelled) return;
        setState("error");
        setMessage(
          authErrorMessage(error) ||
            "This link is invalid or expired. Sign in and resend confirmation.",
        );
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [mode, oobCode, continueUrl, router, refreshEmailVerification]);

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center px-5 py-16">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">
        Vendors Gram
      </p>
      <h1 className="mt-2 font-display text-4xl tracking-tight">
        {state === "success"
          ? "Email confirmed"
          : state === "error"
            ? "Couldn’t confirm"
            : "Confirming email"}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-muted">{message}</p>

      {state === "error" ? (
        <div className="mt-8 flex flex-col gap-3">
          <Link
            href="/login?verify=1"
            className="inline-flex h-12 items-center justify-center rounded-full bg-ink text-sm font-medium text-paper"
          >
            Back to login
          </Link>
          <Link
            href="/"
            className="inline-flex h-12 items-center justify-center rounded-full bg-canvas text-sm font-medium text-ink"
          >
            Home
          </Link>
        </div>
      ) : null}

      {state === "success" && !loading && !user ? (
        <Link
          href="/login?verified=1"
          className="mt-8 inline-flex h-12 items-center justify-center rounded-full bg-ink text-sm font-medium text-paper"
        >
          Sign in
        </Link>
      ) : null}
    </div>
  );
}

export default function AuthActionPage() {
  return (
    <Suspense
      fallback={
        <p className="py-20 text-center text-sm text-muted">Loading…</p>
      }
    >
      <AuthActionInner />
    </Suspense>
  );
}

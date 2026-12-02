"use client";

import { FormEvent, useEffect, useState } from "react";
import { auth } from "@/lib/firebase";
import type { SellerPayout } from "@/data/types";
import { userFacingError } from "@/lib/user-errors";

type BankOption = { name: string; code: string };
type ProviderOption = { code: string; name: string };

export function PayoutSetupCard() {
  const [payout, setPayout] = useState<SellerPayout | null>(null);
  const [banks, setBanks] = useState<BankOption[]>([]);
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [type, setType] = useState<"mobile_money" | "bank">("mobile_money");
  const [accountNumber, setAccountNumber] = useState("");
  const [provider, setProvider] = useState("mtn");
  const [bankCode, setBankCode] = useState("");
  const [accountName, setAccountName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const token = await auth?.currentUser?.getIdToken();
        if (!token) return;
        const response = await fetch("/api/account/payout", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await response.json()) as {
          payout?: SellerPayout | null;
          banks?: BankOption[];
          momoProviders?: ProviderOption[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "Could not load payout.");
        if (cancelled) return;
        setPayout(data.payout || null);
        setBanks(data.banks || []);
        setProviders(data.momoProviders || []);
        if (data.payout?.type) setType(data.payout.type);
        if (data.payout?.accountNumber) setAccountNumber(data.payout.accountNumber);
        if (data.payout?.provider) setProvider(data.payout.provider);
        if (data.payout?.bankCode) setBankCode(data.payout.bankCode);
        if (data.payout?.accountName) setAccountName(data.payout.accountName);
      } catch (err) {
        if (!cancelled) {
          setError(userFacingError(err, "Could not load payout settings."));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (!token) throw new Error("Sign in again.");
      const response = await fetch("/api/account/payout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type,
          accountNumber,
          provider: type === "mobile_money" ? provider : undefined,
          bankCode: type === "bank" ? bankCode : undefined,
          accountName: accountName || undefined,
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        payout?: SellerPayout;
      };
      if (!response.ok || !data.payout) {
        throw new Error(data.error || "Could not save payout.");
      }
      setPayout(data.payout);
      setMessage("Payout method saved. You can redeem Protect orders.");
    } catch (err) {
      setError(userFacingError(err, "Could not save payout method."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-[28px] bg-paper p-5 text-sm text-muted shadow-[0_0_0_1px_var(--color-line)]">
        Loading payout…
      </div>
    );
  }

  return (
    <form
      onSubmit={onSave}
      className="space-y-4 rounded-[28px] bg-paper p-5 shadow-[0_0_0_1px_var(--color-line)] sm:p-6"
    >
      <div>
        <h2 className="font-display text-xl">Payout for Protect</h2>
        <p className="mt-1 text-sm text-muted">
          Where we send money when a buyer’s release code is redeemed. MoMo or
          bank — once is enough.
        </p>
      </div>

      {payout ? (
        <p className="rounded-2xl bg-canvas px-3 py-2 text-sm text-muted">
          Saved: {payout.accountName || "Account"} · {payout.accountNumber}
          {payout.type === "mobile_money" && payout.provider
            ? ` · ${payout.provider.toUpperCase()}`
            : ""}
        </p>
      ) : null}

      <div className="flex gap-2">
        {(
          [
            ["mobile_money", "Mobile money"],
            ["bank", "Bank"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setType(value)}
            className={`h-9 rounded-full px-3 text-xs font-semibold ${
              type === value
                ? "bg-ink text-paper"
                : "bg-canvas text-muted hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {type === "mobile_money" ? (
        <label className="block text-sm font-medium">
          Network
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
            className="mt-1.5 h-11 w-full rounded-2xl bg-canvas px-3 text-sm outline-none"
          >
            {providers.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label className="block text-sm font-medium">
          Bank
          <select
            value={bankCode}
            onChange={(event) => setBankCode(event.target.value)}
            className="mt-1.5 h-11 w-full rounded-2xl bg-canvas px-3 text-sm outline-none"
            required
          >
            <option value="">Select bank</option>
            {banks.map((bank) => (
              <option key={bank.code} value={bank.code}>
                {bank.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="block text-sm font-medium">
        {type === "mobile_money" ? "MoMo number" : "Account number"}
        <input
          value={accountNumber}
          onChange={(event) => setAccountNumber(event.target.value)}
          className="mt-1.5 h-11 w-full rounded-2xl bg-canvas px-3 text-sm outline-none"
          required
        />
      </label>

      <label className="block text-sm font-medium">
        Account name
        <input
          value={accountName}
          onChange={(event) => setAccountName(event.target.value)}
          className="mt-1.5 h-11 w-full rounded-2xl bg-canvas px-3 text-sm outline-none"
          placeholder="As on the account"
        />
      </label>

      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      {message ? <p className="text-sm text-accent-dark">{message}</p> : null}

      <button
        type="submit"
        disabled={busy}
        className="inline-flex h-11 items-center rounded-full bg-ink px-5 text-sm font-medium text-paper hover:bg-accent disabled:opacity-60"
      >
        {busy ? "Saving…" : payout ? "Update payout" : "Save payout"}
      </button>
    </form>
  );
}

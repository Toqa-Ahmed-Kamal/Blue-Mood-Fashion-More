"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { PasswordInput } from "@/components/password-input";

import { storeTexts } from "@/messages/ar";

/** E-mail + password login of a store's dashboard. Shows only the store's name, never the platform's. */
export function EmailLoginForm({ storeName }: { storeName: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      const body = (await response.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (response.ok && body?.success) {
        router.replace("/admin");
        router.refresh();
        return;
      }
      setError(body?.error?.message ?? storeTexts.serviceUnavailable);
    } catch {
      setError(storeTexts.serviceUnavailable);
    }
    setBusy(false);
  }

  return (
    <form className="neutral-card neutral-form" onSubmit={submit}>
      <p className="neutral-kicker">{storeName}</p>
      <h1>{storeTexts.loginTitle}</h1>
      <label>
        {storeTexts.email}
        <input type="email" autoComplete="username" dir="ltr" required value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label>
        {storeTexts.password}
        <PasswordInput autoComplete="current-password" dir="ltr" required value={password} onChange={(event) => setPassword(event.target.value)} />
      </label>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      <button type="submit" className="neutral-button" disabled={busy}>{busy ? storeTexts.signingIn : storeTexts.signIn}</button>
    </form>
  );
}

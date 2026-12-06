"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { PasswordInput } from "@/components/password-input";

import { platformTexts, storeTexts } from "@/messages/ar";

/** Super admin login (/platform/login): e-mail + password of a platform admin account. */
export function PlatformLoginForm() {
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
      const response = await fetch("/api/platform/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      const body = (await response.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (response.ok && body?.success) {
        router.replace("/platform");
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
      <h1>{platformTexts.loginTitle}</h1>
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

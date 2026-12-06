"use client";

import { useState } from "react";

import { PasswordInput } from "@/components/password-input";

import { platformErrorText, storeTexts } from "@/messages/ar";

/** Set / reset password from a one-time link. The token stays in the page; it is sent once, then burnt. */
export function SetPasswordForm({ token, storeName }: { token: string; storeName: string | null }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError(storeTexts.passwordsDiffer);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/set-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password }) });
      const body = (await response.json().catch(() => null)) as { success?: boolean; error?: { code?: string; detail?: string } } | null;
      if (response.ok && body?.success) setDone(true);
      else setError(platformErrorText(body?.error?.code ?? "INVALID_INPUT", body?.error?.detail));
    } catch {
      setError(storeTexts.serviceUnavailable);
    }
    setBusy(false);
  }

  if (done) {
    return (
      <section className="neutral-card">
        <p>{storeTexts.passwordSaved}</p>
        <a className="neutral-button" href="/admin/login">{storeTexts.goToLogin}</a>
      </section>
    );
  }
  return (
    <form className="neutral-card neutral-form" onSubmit={submit}>
      {storeName && <p className="neutral-kicker">{storeName}</p>}
      <h1>{storeTexts.setPasswordTitle}</h1>
      <label>
        {storeTexts.newPassword}
        <PasswordInput autoComplete="new-password" dir="ltr" required minLength={10} value={password} onChange={(event) => setPassword(event.target.value)} />
      </label>
      <label>
        {storeTexts.confirmPassword}
        <PasswordInput autoComplete="new-password" dir="ltr" required minLength={10} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
      </label>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      <button type="submit" className="neutral-button" disabled={busy}>{storeTexts.savePassword}</button>
    </form>
  );
}

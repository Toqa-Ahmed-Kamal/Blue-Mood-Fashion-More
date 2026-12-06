"use client";

import Link from "next/link";
import { useState } from "react";

import { PasswordInput } from "@/components/password-input";

import { platformTexts, storeTexts } from "@/messages/ar";

/** One-time platform setup (/platform/setup): setup key + the first platform admin's account. */
export function PlatformSetupForm() {
  const t = platformTexts.setup;
  const [form, setForm] = useState({ key: "", name: "", email: "", password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const field = (name: keyof typeof form) => ({ value: form[name], onChange: (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [name]: event.target.value }) });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (form.password !== form.confirm) {
      setError(t.passwordMismatch);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/platform/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: form.key, name: form.name, email: form.email, password: form.password }),
      });
      const body = (await response.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (response.ok && body?.success) setDone(true);
      else setError(body?.error?.message ?? storeTexts.serviceUnavailable);
    } catch {
      setError(storeTexts.serviceUnavailable);
    }
    setBusy(false);
  }

  if (done) {
    return (
      <section className="neutral-card neutral-form">
        <h1>{t.title}</h1>
        <p role="status">{t.success}</p>
        <Link className="neutral-button" href="/platform/login">
          {t.goToLogin}
        </Link>
      </section>
    );
  }

  return (
    <form className="neutral-card neutral-form" onSubmit={submit}>
      <h1>{t.title}</h1>
      <p className="neutral-muted">{t.intro}</p>
      <label>
        {t.key}
        <PasswordInput autoComplete="off" dir="ltr" required {...field("key")} />
        <small className="neutral-muted">
          {t.keyHint} <bdi dir="ltr">PLATFORM_SETUP_KEY</bdi>
        </small>
      </label>
      <label>
        {t.name}
        <input type="text" autoComplete="name" required minLength={2} maxLength={80} {...field("name")} />
      </label>
      <label>
        {storeTexts.email}
        <input type="email" autoComplete="username" dir="ltr" required {...field("email")} />
      </label>
      <label>
        {storeTexts.password}
        <PasswordInput autoComplete="new-password" dir="ltr" required minLength={10} maxLength={128} {...field("password")} />
        <small className="neutral-muted">{t.passwordHint}</small>
      </label>
      <label>
        {t.confirmPassword}
        <PasswordInput autoComplete="new-password" dir="ltr" required minLength={10} maxLength={128} {...field("confirm")} />
      </label>
      {error && <p className="neutral-error" role="alert">{error}</p>}
      <button type="submit" className="neutral-button" disabled={busy}>{busy ? t.working : t.submit}</button>
    </form>
  );
}

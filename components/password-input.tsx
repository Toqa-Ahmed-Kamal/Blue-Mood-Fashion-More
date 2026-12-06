"use client";

import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";

/** A password field with an eye button that shows / hides what was typed. Takes every <input> prop but `type`. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  const label = shown ? "إخفاء كلمة المرور" : "إظهار كلمة المرور";
  return (
    <span className="password-field">
      <input {...props} type={shown ? "text" : "password"} />
      <button type="button" className="password-eye" onClick={() => setShown((value) => !value)} aria-label={label} title={label} aria-pressed={shown}>
        {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </span>
  );
}

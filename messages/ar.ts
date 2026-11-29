// Arabic UI text for the platform (stores / users / login). New code never writes UI text inline: it uses a code
// and looks it up here. Wording is neutral (addresses nobody as he or she).
import type { PlatformErrorCode } from "../lib/platform/errors.ts";

export const platformErrors: Record<PlatformErrorCode, string> = {
  INVALID_INPUT: "البيانات المدخلة غير صحيحة.",
  SLUG_TAKEN: "الاسم المختصر مستخدم بالفعل لمتجر آخر.",
  HOST_TAKEN: "العنوان مرتبط بالفعل بمتجر آخر.",
  EMAIL_TAKEN: "البريد الإلكتروني مسجل بالفعل.",
  NOT_FOUND: "العنصر غير موجود.",
  STORE_NOT_FOUND: "المتجر غير موجود.",
  USER_NOT_FOUND: "المستخدم غير موجود.",
  PLAN_NOT_FOUND: "الباقة غير موجودة.",
  LAST_OWNER: "لا يمكن إزالة آخر مالك للمتجر. يلزم تعيين مالك آخر أولًا.",
  LAST_PLATFORM_ADMIN: "لا يمكن تعطيل آخر مسؤول للمنصة.",
  STAFF_LIMIT: "تم الوصول للحد الأقصى لعدد الموظفين في باقة المتجر.",
  TOKEN_INVALID: "الرابط غير صالح أو انتهت صلاحيته أو سبق استخدامه.",
  DATABASE_UNAVAILABLE: "تعذر الوصول لقاعدة البيانات. يرجى المحاولة لاحقًا.",
};

/** Validation codes from lib/platform/validation.ts. */
export const validationErrors: Record<string, string> = {
  SLUG_TOO_SHORT: "الاسم المختصر 3 أحرف على الأقل.",
  SLUG_TOO_LONG: "الاسم المختصر 40 حرفًا على الأكثر.",
  SLUG_FORMAT: "الاسم المختصر حروف إنجليزية صغيرة وأرقام وشرطة (-) فقط.",
  SLUG_RESERVED: "هذا الاسم المختصر محجوز للمنصة.",
  HOST_FORMAT: "العنوان غير صحيح. مثال: store-name.vercel.app",
  EMAIL_FORMAT: "البريد الإلكتروني غير صحيح.",
  NAME_TOO_SHORT: "الاسم قصير جدًا.",
  NAME_TOO_LONG: "الاسم طويل جدًا.",
  PLAN_FORMAT: "الباقة غير صحيحة.",
  PASSWORD_TOO_SHORT: "كلمة المرور 10 أحرف على الأقل.",
  PASSWORD_TOO_LONG: "كلمة المرور طويلة جدًا.",
  CURRENCY_FORMAT: "العملة غير صحيحة.",
  LOCALE_FORMAT: "اللغة غير صحيحة.",
  USER_ID_FORMAT: "المستخدم غير صحيح.",
  STORE_ID_FORMAT: "المتجر غير صحيح.",
};

export function platformErrorText(code: string, detail?: string | null): string {
  if (code === "INVALID_INPUT" && detail && validationErrors[detail]) return validationErrors[detail];
  return (platformErrors as Record<string, string>)[code] ?? platformErrors.INVALID_INPUT;
}

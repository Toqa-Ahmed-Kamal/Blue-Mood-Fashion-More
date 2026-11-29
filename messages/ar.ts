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
  COLOR_FORMAT: "اللون غير صحيح. مثال: #1f6feb",
};

/** Store pages for any store other than Blue Mood, and the e-mail login. Neutral wording, no platform name. */
export const storeTexts = {
  preparingTitle: "المتجر تحت التجهيز",
  preparingBody: "المتجر قيد الإعداد حاليًا وسيكون متاحًا قريبًا.",
  unavailableTitle: "المتجر غير متاح",
  unavailableBody: "المتجر غير متاح حاليًا.",
  notFoundTitle: "الصفحة غير موجودة",
  notFoundBody: "العنوان المطلوب غير موجود.",
  subscriptionInactive: "الاشتراك غير فعال. يرجى التواصل مع إدارة المنصة لتجديده.",
  subscriptionInactiveTitle: "الاشتراك غير فعال",
  loginTitle: "تسجيل الدخول",
  email: "البريد الإلكتروني",
  password: "كلمة المرور",
  signIn: "دخول",
  signingIn: "جارٍ الدخول…",
  signOut: "تسجيل الخروج",
  wrongCredentials: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
  notMember: "لا توجد صلاحية دخول لهذا المتجر بهذا الحساب.",
  lockedOut: "تم إيقاف المحاولات مؤقتًا بسبب تكرار الإدخال الخاطئ. يمكن المحاولة بعد {minutes} دقيقة.",
  serviceUnavailable: "الخدمة غير متاحة الآن. يرجى المحاولة لاحقًا.",
  setPasswordTitle: "تعيين كلمة المرور",
  newPassword: "كلمة المرور الجديدة",
  confirmPassword: "تأكيد كلمة المرور",
  passwordsDiffer: "كلمتا المرور غير متطابقتين.",
  savePassword: "حفظ كلمة المرور",
  passwordSaved: "تم حفظ كلمة المرور. يمكن تسجيل الدخول الآن.",
  goToLogin: "الانتقال لتسجيل الدخول",
  dashboardTitle: "لوحة التحكم",
  signedInAs: "تم الدخول باسم {name}",
  roleLabel: "الصلاحية: {role}",
  roles: { owner: "مالك", admin: "مدير", staff: "موظف" },
  dashboardComing: "شاشات إدارة المتجر قيد التجهيز.",
  impersonationBanner: "دخول كمسؤول منصة بصلاحية المالك ({name}). كل الإجراءات مسجلة.",
  endImpersonation: "إنهاء الجلسة",
  impersonationFailed: "رابط الدخول غير صالح أو انتهت صلاحيته.",
} as const;

export const fillText = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));

export function platformErrorText(code: string, detail?: string | null): string {
  if (code === "INVALID_INPUT" && detail && validationErrors[detail]) return validationErrors[detail];
  return (platformErrors as Record<string, string>)[code] ?? platformErrors.INVALID_INPUT;
}

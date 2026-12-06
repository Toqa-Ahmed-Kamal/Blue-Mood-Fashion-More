// Ready-made starts for a new store (pure, tested): its product sections, each with a short line shown under its
// title. Picked by the super admin when creating the store; the owner can rename, reorder or remove them later.
// The sections' texts are neutral (they show on the store); the labels are for the super admin only.
import type { ShopCategory } from "./shop.ts";

export type ShopTemplate = { id: string; label: string; sections: { name: string; description: string }[] };

export const SHOP_TEMPLATES: readonly ShopTemplate[] = [
  { id: "empty", label: "بدون أقسام (يضيفها المالك)", sections: [] },
  {
    id: "home-wear",
    label: "ملابس منزلية وشتوية (نفس أقسام Blue Mood)",
    sections: [
      { name: "عبايات", description: "قطيفة بتطريز راقٍ لكل يوم" },
      { name: "أرواب", description: "فرو ناعم ودافئ بغطاء رأس" },
      { name: "بيجامات", description: "فليس وفرو ناعم" },
      { name: "بلانكيت", description: "بطانية تُلبس، دافئة وعملية" },
      { name: "سالوبيت", description: "قطعة واحدة دافئة بغطاء رأس وسوستة" },
      { name: "كاجوال", description: "ملابس مريحة لكل يوم" },
      { name: "أسدالات", description: "قطيفة ناعمة، مقاس واحد" },
    ],
  },
  {
    id: "fashion",
    label: "ملابس عامة",
    sections: [
      { name: "حريمي", description: "أحدث الموديلات" },
      { name: "رجالي", description: "أحدث الموديلات" },
      { name: "أطفال", description: "مريح وآمن للأطفال" },
      { name: "إكسسوارات", description: "لإكمال الإطلالة" },
      { name: "تخفيضات", description: "عروض لفترة محدودة" },
    ],
  },
  {
    id: "bags-accessories",
    label: "شنط وإكسسوارات",
    sections: [
      { name: "شنط", description: "شنط يد وكتف" },
      { name: "محافظ", description: "محافظ بأحجام مختلفة" },
      { name: "إكسسوارات", description: "قطع تكمل الإطلالة" },
      { name: "هدايا", description: "اختيارات مناسبة للهدايا" },
    ],
  },
];

export const findTemplate = (id: unknown) => SHOP_TEMPLATES.find((template) => template.id === id) ?? null;

/** The template's sections as the store's categories (new IDs). */
export function templateCategories(template: ShopTemplate, makeId: () => string): ShopCategory[] {
  return template.sections.map((section) => ({ id: makeId(), name: section.name, description: section.description }));
}

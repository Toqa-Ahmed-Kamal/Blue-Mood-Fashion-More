# تشغيل قاعدة المنصة (Postgres) — خطوات الإعداد والـ backup والـ rollback

الجداول دي خاصة بالمنصة بس: المتاجر، وعناوينها، والمستخدمين، والعضويات، والباقات، وسجل العمليات، والروابط اللي بتتستخدم مرة واحدة.
داتا التشغيل (الأوردرات والمنتجات والمخزون والفلوس) بتفضل في Redis زي ما هي.
**الـ seed مش بيلمس Redis خالص**، فداتا Blue Mood مش بتتحرك ولا بتتغير.

## 1) الإعداد مرة واحدة (مجاني: Neon Free)

1. في Vercel: Storage ← Create ← Neon (Free) ← اربطيها بمشروع البلو مود. Vercel بيضيف `DATABASE_URL` لوحده.
2. في Neon اعملي **branch تاني اسمه `preview` يبقى فاضي (schema only)**، من غير ما يتنسخ عليه داتا prod:
   - Neon Console ← Branches ← New branch ← اختاري **"Schema only"** لو موجود. لو مش موجود، اعملي branch جديد من غير parent data، أو قاعدة جديدة فاضية في نفس المشروع.
   - حطي الـ connection string بتاعه في Vercel ← Settings ← Environment Variables ← `DATABASE_URL` على **Preview بس**.
   - خلي `DATABASE_URL` بتاع prod على **Production بس**.
3. للتطوير على جهازك: branch تالت `dev`، والـ URL بتاعه يتحط في `.env.local`. ممنوع تستخدمي URL بتاع prod على جهازك.

| المتغير | فين | ملاحظات |
|---|---|---|
| `DATABASE_URL` | Production / Preview / `.env.local` | قاعدة مختلفة لكل بيئة |
| `BM_HOSTS` | Production (وPreview لو محتاجة) | كل عناوين البلو مود الحالية، مفصولة بفاصلة |
| `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` | على جهازك وقت الـ seed بس | تتمسح بعد أول تشغيل. الباسورد 10 حروف على الأقل |
| `BM_OWNER_EMAIL` / `BM_OWNER_NAME` | على جهازك وقت الـ seed بس | حساب مالكة البلو مود الجديد. الباسورد بيتعمل من رابط بيشتغل مرة واحدة |

مفاتيح Redis بتاعة المنصة متقسمة لوحدها حسب البيئة تحت `bm:{prod|preview|dev}:v1:platform:`.

## 1.2) الإعداد من المتصفح (من غير أوامر على الجهاز)

بديل لـ `migrate` + `seed` على prod، لو مش عايزة تشغّلي أوامر:

1. في Vercel: Storage ← Create ← Neon (Free) ← Connect للمشروع، والبيئة **Production**. ده بيضيف `DATABASE_URL`.
2. في Vercel ← Settings ← Environment Variables، على **Production**:
   - `PLATFORM_HOSTS` = العنوان اللي هتفتحي منه اللوحة. ممكن يكون نفس عنوان البلو مود (`blue-mood-fashion-more.vercel.app`): المسارات اللي بتبدأ بـ `/platform` بس هي اللي بتروح للوحة.
   - `PLATFORM_SETUP_KEY` = كلمة سر طويلة (16 حرف على الأقل) تكتبيها في صفحة الإعداد.
3. Deployments ← آخر deploy ← Redeploy.
4. افتحي `https://<PLATFORM_HOSTS>/platform/setup`، واكتبي المفتاح واسمك وبريدك وباسورد (10 حروف على الأقل).
   الصفحة بتطبّق المايجريشنز، وبتسجّل البلو مود وعناوين `BM_HOSTS`، وبتعمل حساب مسؤول المنصة.
5. بعد ما الإعداد يخلص، الصفحة بتقفل لوحدها، وبعدها الدخول بيكون من `/platform/login`. ممكن تمسحي `PLATFORM_SETUP_KEY` بعدها.

- المفتاح الغلط بيتحسب زي الدخول الغلط: 5 مرات في 15 دقيقة وبعدها بيتقفل.
- الصفحة بتشتغل بس على `PLATFORM_HOSTS`، وبترد 404 على أي عنوان تاني.

## 1.5) شاشة إدارة المتاجر (`/platform`)

- `PLATFORM_HOSTS` في Vercel: العنوان اللي هتفتحي منه الشاشة (مثلًا `platform-xyz.vercel.app`). الشاشة بترد 404 على أي عنوان تاني، ومنها على عنوان البلو مود.
- الدخول بحساب مسؤول المنصة اللي اتعمل في الـ seed (`PLATFORM_ADMIN_EMAIL`)، من `/platform/login`.
- **متجر جديد:** الاسم، والاسم المختصر، والعنوان، والباقة، وتجربة أو اشتراك مدفوع، وبيانات المالك. لو بريد المالك مسجل قبل كده، نفس الحساب بيبقى مالك المتجر الجديد. لو جديد، بيظهر رابط تعيين كلمة المرور **مرة واحدة** (48 ساعة، مرة واحدة)، وبيتبعت للمالك يدويًا.
- **العنوان لازم يتضاف كمان في Vercel** (Settings ← Domains) عشان يوصل للموقع أصلًا. الشاشة بتربطه بالمتجر بس.
- من "إدارة": تجديد بعدد أيام، إيقاف / تفعيل، تغيير الباقة والتواريخ واللون، إضافة وحذف عناوين، و"دخول كمالك".

## 2) قبل أي تشغيل على prod: backup

1. **Postgres:** في Neon Console ← Branches ← اعملي branch من `main` اسمه `backup-YYYY-MM-DD`. ده نسخة كاملة في لحظتها ومجاني.
2. **Redis:** الـ seed مش بيكتب في Redis، فمفيش داعي لـ backup هنا. لو حابة تتأكدي: Upstash Console ← Data Browser، وراجعي إن مفيش أي مفتاح جديد بعد التشغيل غير تحت `platform:`.
3. اكتبي رقم آخر deploy شغال في Vercel، عشان لو احتجتي ترجعيله بـ Promote.

## 3) الترتيب (preview الأول، وبعده prod)

```bash
# على جهازك. الـ DATABASE_URL هنا بتاع البيئة اللي شغالة عليها
npm run platform:db -- status                       # المايجريشنز المطبّقة، والبيئة المكتوبة على القاعدة
npm run platform:db -- migrate --dry-run            # يعرض المايجريشنز اللي هتتطبق من غير ما يكتب حاجة
npm run platform:db -- migrate                      # يطبّق
npm run platform:db -- seed --env=preview --demo --dry-run   # يعرض كل خطوة ويعمل rollback
npm run platform:db -- seed --env=preview --demo             # تشغيل حقيقي (preview: بيعمل متجر تجريبي)

# prod: بعد الـ backup بس
npm run platform:db -- seed --env=production --dry-run --confirm-production
npm run platform:db -- seed --env=production --confirm-production
```

- **الـ seed آمن لو اتكرر.** أي حاجة موجودة بتتساب زي ما هي، وعمره ما بيغيّر باسورد موجود.
- **القاعدة بتتوسم بالبيئة بتاعتها** في جدول `platform_meta`. يعني لو قاعدة preview اتشغل عليها seed بتاع production، أو العكس، الـ seed بيرفض ومش بيغيّر حاجة.
- **المتجر التجريبي (`--demo`) مستحيل يتعمل على production.**
- **رابط تعيين الباسورد** بيظهر مرة واحدة في الـ terminal، وبيشتغل مرة واحدة لمدة ٤٨ ساعة. انسخيه بإيدك، ومتحطيهوش في أي مكان تاني. مش بيتخزن غير الـ hash بتاعه.

## 4) Rollback

| المشكلة | الحل |
|---|---|
| الـ seed فشل في النص | مش محتاج حاجة: كله transaction واحدة، فبيترجع لوحده |
| عايزة ترجعي لحالة قبل الـ seed | Neon ← Branches ← `backup-…` ← "Restore"، أو اعملي `DATABASE_URL` يشاور على الـ branch ده |
| عايزة تلغي المنصة كلها | امسحي `DATABASE_URL` من Vercel. البلو مود بيشتغل من Redis زي ما هو، لأن القاعدة دي جديدة ومش بيعتمد عليها |
| deploy جديد عمل مشكلة | Vercel ← Deployments ← آخر deploy سليم ← Promote to Production |

## 5) لو القاعدة اتغيرت بعدين

`npx drizzle-kit generate --name <وصف>`، وبعدها راجعي ملف SQL اللي اتعمل في `drizzle/`، وبعدها `migrate --dry-run`، وبعدها `migrate`. افتكري تطبّقيها على preview قبل prod.

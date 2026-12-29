# كُورڤاكس (Koorvax)

منصة **PWA** لإدارة الأعمال المتعددة (المزارع، المصانع، المدارس، الشركات) مع دعم العمل **أوفلاين**، وتخزين التسجيلات الصوتية في **IndexedDB**، وتأكيد قبل الحذف، ومزامنة سحابية عبر **Cloudflare Worker + D1**.

## الملفات الأساسية
- `index.html`: واجهة التطبيق الكاملة (GitHub Pages).
- `manifest.json`: إعدادات تثبيت التطبيق (PWA).
- `sw.js`: Service Worker بكاش `koorvax-offline-v6` ووضع Network-First للصفحات لتفادي الكاش القديم.
- `worker.js`: كود Cloudflare Worker (API + مزامنة المواقع + الباقات + لوحة `/admin`).

## خطوات النشر
1. ارفع `index.html` و`manifest.json` و`sw.js` و`README.md` في جذر فرع `main` على GitHub، وفعّل **GitHub Pages** من `main` / `/(root)`.
2. الصق `worker.js` في Cloudflare Worker (`koorvax`) واضغط **Deploy**.
3. تأكد من ربط **D1** باسم `DB` وإضافة Secret باسم `ADMIN_SECRET`.

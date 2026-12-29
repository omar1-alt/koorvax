# كُورڤاكس (Koorvax)

منصة PWA لإدارة الباقات والاشتراكات مع تتبع يدوي لتحويلات فودافون كاش (`01007968078`) ولوحة مسؤول لإرسال الهدايا وتفعيل الباقات.

## الملفات المرفقة
- `index.html`: واجهة المستخدم للرفع على GitHub Pages.
- `manifest.json`: إعدادات تثبيت التطبيق (PWA).
- `sw.js`: Service Worker للكاش الأساسي.
- `worker.js`: كود Cloudflare Worker (API + صفحة المسؤول `/admin`).
- `schema.sql`: مخطط جداول قاعدة البيانات Cloudflare D1 (`DB`).

## النشر
1. ارفع `index.html` و`manifest.json` و`sw.js` إلى مستودع GitHub وفعّل GitHub Pages.
2. في Cloudflare Worker (`koorvax`) الصق `worker.js` واضغط **Deploy**.
3. تأكد من ربط D1 باسم `DB` وإضافة Secret باسم `ADMIN_SECRET`.

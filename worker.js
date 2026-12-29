export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Secret',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders },
      });

    const normPhone = (raw) => {
      const ar = '٠١٢٣٤٥٦٧٨٩';
      let s = String(raw || '').replace(/[٠-٩]/g, (d) => String(ar.indexOf(d)));
      s = s.replace(/[^\d]/g, '');
      if (s.startsWith('0020')) s = s.slice(4);
      else if (s.startsWith('20') && s.length === 12) s = s.slice(2);
      return s;
    };

    // Fallback memory store when D1 binding (env.DB) is not attached
    const g = globalThis;
    if (!g.__koorvaxMem) {
      g.__koorvaxMem = { subs: new Map(), payments: [], sites: new Map() };
    }

    const hasDB = Boolean(env && env.DB);

    try {
      if (hasDB && !g.__koorvaxDbReady) {
        await env.DB.batch([
          env.DB.prepare(`CREATE TABLE IF NOT EXISTS subscriptions (
            phone TEXT PRIMARY KEY,
            plan_key TEXT NOT NULL DEFAULT 'free',
            expires_at TEXT,
            gifts_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL
          )`),
          env.DB.prepare(`CREATE TABLE IF NOT EXISTS payments (
            id TEXT PRIMARY KEY,
            phone TEXT NOT NULL,
            sender_phone TEXT,
            plan_key TEXT,
            amount INTEGER DEFAULT 0,
            ref_code TEXT,
            status TEXT DEFAULT 'pending_review',
            payload_json TEXT,
            created_at TEXT NOT NULL
          )`),
          env.DB.prepare(`CREATE TABLE IF NOT EXISTS user_sites (
            phone TEXT PRIMARY KEY,
            sites_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL
          )`),
        ]);
        g.__koorvaxDbReady = true;
      }

      if (url.pathname === '/api/health') {
        return json({ ok: true, service: 'koorvax-worker', db: hasDB, time: new Date().toISOString() });
      }

      if (url.pathname === '/api/payments/vodafone' && request.method === 'POST') {
        const body = await request.json();
        const phone = normPhone(body.phone || body.user?.phone);
        const senderPhone = normPhone(body.senderPhone);
        if (!phone && !senderPhone) return json({ ok: false, message: 'رقم الهاتف مطلوب' }, 400);
        const id = 'PAY-' + Date.now();
        const now = new Date().toISOString();
        const record = {
          id,
          phone: phone || senderPhone,
          sender_phone: senderPhone,
          plan_key: body.planKey || 'free',
          amount: Number(body.amount || 0),
          ref_code: String(body.refCode || ''),
          status: 'pending_review',
          payload_json: JSON.stringify(body),
          created_at: now,
        };
        if (hasDB) {
          await env.DB.prepare(
            `INSERT INTO payments (id, phone, sender_phone, plan_key, amount, ref_code, status, payload_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending_review', ?7, ?8)`
          ).bind(
            record.id, record.phone, record.sender_phone, record.plan_key,
            record.amount, record.ref_code, record.payload_json, record.created_at
          ).run();
        } else {
          g.__koorvaxMem.payments.unshift(record);
        }
        return json({ ok: true, id, message: 'تم استلام إشعار التحويل وهو قيد المراجعة.' });
      }

      if (url.pathname === '/api/subscription' && request.method === 'GET') {
        const phone = normPhone(url.searchParams.get('phone'));
        if (!phone) return json({ ok: false, message: 'phone مطلوب' }, 400);
        if (!hasDB) {
          const row = g.__koorvaxMem.subs.get(phone);
          if (!row) return json({ ok: true, phone, planKey: 'free', expiresAt: null, gifts: [] });
          return json({ ok: true, phone, ...row });
        }
        const row = await env.DB.prepare('SELECT * FROM subscriptions WHERE phone = ?1').bind(phone).first();
        if (!row) return json({ ok: true, phone, planKey: 'free', expiresAt: null, gifts: [] });
        return json({
          ok: true,
          phone,
          planKey: row.plan_key || 'free',
          expiresAt: row.expires_at || null,
          gifts: JSON.parse(row.gifts_json || '[]'),
        });
      }

      if (url.pathname === '/api/sync' && request.method === 'GET') {
        const phone = normPhone(url.searchParams.get('phone'));
        if (!phone) return json({ ok: false, message: 'phone مطلوب' }, 400);
        if (!hasDB) return json({ ok: true, phone, sites: g.__koorvaxMem.sites.get(phone) || [] });
        const row = await env.DB.prepare('SELECT sites_json FROM user_sites WHERE phone = ?1').bind(phone).first();
        return json({ ok: true, phone, sites: row ? JSON.parse(row.sites_json || '[]') : [] });
      }

      if (url.pathname === '/api/sync' && request.method === 'POST') {
        const body = await request.json();
        const phone = normPhone(body.phone);
        if (!phone) return json({ ok: false, message: 'phone مطلوب' }, 400);
        const sites = Array.isArray(body.sites) ? body.sites : [];
        if (hasDB) {
          await env.DB.prepare(
            `INSERT INTO user_sites (phone, sites_json, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(phone) DO UPDATE SET sites_json = excluded.sites_json, updated_at = excluded.updated_at`
          ).bind(phone, JSON.stringify(sites), new Date().toISOString()).run();
        } else {
          g.__koorvaxMem.sites.set(phone, sites);
        }
        return json({ ok: true, count: sites.length });
      }

      const secret = request.headers.get('X-Admin-Secret') || url.searchParams.get('secret') || '';
      const isAdmin = !env.ADMIN_SECRET || secret === env.ADMIN_SECRET;

      if (url.pathname.startsWith('/api/admin/')) {
        if (!isAdmin) return json({ ok: false, message: 'كلمة الأدمن غير صحيحة' }, 401);

        if (url.pathname === '/api/admin/payments' && request.method === 'GET') {
          const rows = hasDB
            ? (await env.DB.prepare('SELECT * FROM payments ORDER BY created_at DESC LIMIT 100').all()).results
            : g.__koorvaxMem.payments;
          return json({ ok: true, payments: rows, storage: hasDB ? 'D1' : 'memory' });
        }

        if (url.pathname === '/api/admin/activate' && request.method === 'POST') {
          const body = await request.json();
          const phone = normPhone(body.phone);
          if (!phone) return json({ ok: false, message: 'رقم الهاتف مطلوب' }, 400);
          const planKey = body.planKey || 'free';
          const days = Number(body.days || 30);
          const expiresAt = new Date(Date.now() + days * 86400000).toISOString();

          if (hasDB) {
            const existing = await env.DB.prepare('SELECT gifts_json FROM subscriptions WHERE phone = ?1').bind(phone).first();
            const gifts = existing ? JSON.parse(existing.gifts_json || '[]') : [];
            if (body.gift) gifts.push({ note: String(body.gift), at: new Date().toISOString() });
            await env.DB.prepare(
              `INSERT INTO subscriptions (phone, plan_key, expires_at, gifts_json, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5)
               ON CONFLICT(phone) DO UPDATE SET plan_key = excluded.plan_key, expires_at = excluded.expires_at, gifts_json = excluded.gifts_json, updated_at = excluded.updated_at`
            ).bind(phone, planKey, expiresAt, JSON.stringify(gifts), new Date().toISOString()).run();
            if (body.paymentId) {
              await env.DB.prepare("UPDATE payments SET status = 'approved' WHERE id = ?1").bind(body.paymentId).run();
            }
          } else {
            const prev = g.__koorvaxMem.subs.get(phone) || { gifts: [] };
            if (body.gift) prev.gifts.push({ note: String(body.gift), at: new Date().toISOString() });
            g.__koorvaxMem.subs.set(phone, { planKey, expiresAt, gifts: prev.gifts });
            if (body.paymentId) {
              const p = g.__koorvaxMem.payments.find(x => x.id === body.paymentId);
              if (p) p.status = 'approved';
            }
          }
          return json({ ok: true, phone, planKey, expiresAt });
        }
      }

      if (url.pathname === '/admin') {
        const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="#064e3b"/></linearGradient><linearGradient id="k" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#34d399"/><stop offset="100%" stop-color="#10b981"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="url(#bg)"/><circle cx="256" cy="256" r="176" fill="none" stroke="#10b981" stroke-opacity="0.25" stroke-width="12"/><path d="M148 128 H212 V242 L322 128 H398 L282 248 L404 384 H326 L224 270 V384 H148 Z" fill="url(#k)"/><circle cx="368" cy="368" r="42" fill="#0f172a" stroke="#fbbf24" stroke-width="12"/><circle cx="368" cy="368" r="14" fill="#fbbf24"/></svg>`;
        const logoUri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(logoSvg);

        return new Response(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>مراجعة طلبات الاشتراك — Koorvax</title>
  <link rel="icon" href="${logoUri}">
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">
  <style>
    *{box-sizing:border-box}
    body{margin:0;font-family:'Cairo',sans-serif;background:#0b1120;color:#f8fafc;padding:20px}
    .wrap{max-width:560px;margin:0 auto;display:grid;gap:18px}
    .card{background:#111827;border:1px solid #1f2937;border-radius:20px;padding:22px;box-shadow:0 18px 40px rgba(0,0,0,.35)}
    .brand{display:flex;align-items:center;gap:12px;margin-bottom:8px}
    .brand img{width:42px;height:42px;border-radius:12px}
    h1,h2{margin:0;font-size:20px;font-weight:800}
    .sub{margin:8px 0 16px;color:#94a3b8;font-size:13px;line-height:1.7}
    .field{width:100%;background:#0f172a;border:1px solid #273549;color:#f8fafc;border-radius:14px;padding:13px 15px;font-size:14px;margin-bottom:12px;outline:none;font-family:inherit}
    .field:focus{border-color:#f59e0b}
    .btn-gold{background:#eab308;color:#0f172a;border:0;border-radius:14px;padding:13px 20px;font-weight:800;font-size:15px;cursor:pointer;font-family:inherit}
    .btn-gold:hover{background:#facc15}
    .status{margin-top:12px;font-size:13px;color:#cbd5e1;text-align:left}
    .item{background:#0f172a;border:1px solid #273549;border-radius:14px;padding:12px;margin-top:10px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:13px}
    .btn-sm{background:#10b981;color:#052e16;border:0;border-radius:10px;padding:7px 12px;font-weight:700;cursor:pointer;font-family:inherit}
  </style>
</head>
<body>
  <div class="wrap">
    <section class="card">
      <div class="brand">
        <img src="${logoUri}" alt="Koorvax">
        <h1>مراجعة طلبات الاشتراك</h1>
      </div>
      <p class="sub">الصفحة دي ماتحتويش أي سر. كلمة الأدمن بتتكتب هنا وتتحفظ في متصفحك أنت بس.</p>
      <input id="workerUrl" class="field" dir="ltr" placeholder="https://koorvax.on2006ar.workers.dev">
      <input id="adminSecret" class="field" type="password" placeholder="كلمة سر الأدمن">
      <button class="btn-gold" onclick="saveAndLoad()">حفظ وتحديث الطلبات</button>
      <div id="statusMsg" class="status">مفيش طلبات جديدة ✓</div>
      <div id="paymentsList"></div>
    </section>

    <section class="card">
      <h2>🎁 إهداء اشتراك مجاني</h2>
      <p class="sub">للعروض أو التعويض أو التجربة. العميل لازم يكون مسجّل في المنصة الأول.</p>
      <input id="giftPhone" class="field" dir="ltr" placeholder="رقم هاتف العميل (مثال: 01019577159)">
      <select id="giftPlan" class="field">
        <option value="vip" selected>VIP غير محدود 👑 — 950 ج</option>
        <option value="enterprise">باقة الشركات — 600 ج</option>
        <option value="business">باقة الأعمال ⭐ — 350 ج</option>
        <option value="growth">باقة النمو — 250 ج</option>
        <option value="starter">باقة البداية — 150 ج</option>
        <option value="free">المجانية — 0 ج</option>
      </select>
      <input id="giftDays" class="field" type="number" value="30" min="1">
      <button class="btn-gold" onclick="sendGift()">إهداء الاشتراك</button>
      <div id="giftMsg" class="status"></div>
    </section>
  </div>

  <script>
    const urlInput = document.getElementById('workerUrl');
    const secInput = document.getElementById('adminSecret');
    urlInput.value = localStorage.getItem('kv_admin_url') || location.origin;
    secInput.value = localStorage.getItem('kv_admin_secret') || '';

    function baseUrl() {
      return (urlInput.value || location.origin).trim().replace(/\\/+$/, '');
    }

    async function saveAndLoad() {
      localStorage.setItem('kv_admin_url', baseUrl());
      localStorage.setItem('kv_admin_secret', secInput.value);
      const statusEl = document.getElementById('statusMsg');
      const listEl = document.getElementById('paymentsList');
      statusEl.textContent = 'جاري التحميل...';
      try {
        const res = await fetch(baseUrl() + '/api/admin/payments', {
          headers: { 'X-Admin-Secret': secInput.value }
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          statusEl.textContent = data.message || 'تعذر تحميل الطلبات';
          listEl.innerHTML = '';
          return;
        }
        const rows = data.payments || [];
        statusEl.textContent = rows.length ? ('عدد الطلبات: ' + rows.length + ' (' + (data.storage || '') + ')') : 'مفيش طلبات جديدة ✓';
        listEl.innerHTML = rows.map(p =>
          '<div class="item"><div><b>' + p.phone + '</b> — ' + p.plan_key + ' (' + p.amount + ' ج)<br><small>' + p.status + '</small></div>' +
          '<button class="btn-sm" onclick="approvePayment(\\'' + p.id + '\\',\\'' + p.phone + '\\',\\'' + p.plan_key + '\\')">تفعيل</button></div>'
        ).join('');
      } catch {
        statusEl.textContent = 'تعذر الاتصال بالـ Worker';
      }
    }

    async function approvePayment(paymentId, phone, planKey) {
      const days = Number(document.getElementById('giftDays').value || 30);
      const res = await fetch(baseUrl() + '/api/admin/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': secInput.value },
        body: JSON.stringify({ paymentId, phone, planKey, days })
      });
      const data = await res.json();
      alert(data.ok ? 'تم تفعيل الاشتراك ✓' : (data.message || 'فشل التفعيل'));
      saveAndLoad();
    }

    async function sendGift() {
      const phone = document.getElementById('giftPhone').value.trim();
      const planKey = document.getElementById('giftPlan').value;
      const days = Number(document.getElementById('giftDays').value || 30);
      const msg = document.getElementById('giftMsg');
      if (!phone) { msg.textContent = 'اكتب رقم الهاتف الأول'; return; }
      const res = await fetch(baseUrl() + '/api/admin/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': secInput.value },
        body: JSON.stringify({ phone, planKey, days, gift: 'هدية من الإدارة' })
      });
      const data = await res.json();
      msg.textContent = data.ok ? ('تم إهداء ' + planKey + ' لمدة ' + days + ' يوم ✓') : (data.message || 'فشل الإهداء');
    }

    if (secInput.value) saveAndLoad();
  </script>
</body>
</html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      return json({ ok: false, message: 'Not found' }, 404);
    } catch (err) {
      return json({ ok: false, message: err.message || 'Server error' }, 500);
    }
  }
};

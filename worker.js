export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const BRAND = env.BRAND_NAME || "كُورڤاكس (Koorvax)";
    const VODAFONE_CASH = env.VODAFONE_CASH_PHONE || "01007968078";

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Admin-Secret",
      "Content-Type": "application/json; charset=utf-8",
    };

    const PLAN_LIMITS = {
      free: { name: "باقة الفرد / العامل العادي (المجانية)", price: 0, maxSites: 1, maxWorkers: 2 },
      starter: { name: "البداية", price: 150, maxSites: 3, maxWorkers: 10 },
      growth: { name: "النمو", price: 250, maxSites: 6, maxWorkers: 25 },
      business: { name: "الأعمال ⭐", price: 350, maxSites: 12, maxWorkers: 60 },
      enterprise: { name: "الشركات", price: 600, maxSites: 30, maxWorkers: 150 },
      vip: { name: "VIP غير محدود 👑", price: 950, maxSites: -1, maxWorkers: -1 },
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    function jsonRes(data, status = 200) {
      return new Response(JSON.stringify(data), { status, headers: corsHeaders });
    }

    function isAdmin(request, body = null) {
      const secret = env.ADMIN_SECRET;
      if (!secret) return false;
      const headerSecret = request.headers.get("X-Admin-Secret");
      const querySecret = url.searchParams.get("secret");
      const bodySecret = body && body.secret;
      return headerSecret === secret || querySecret === secret || bodySecret === secret;
    }

    async function ensureAdminTables() {
      if (!env.DB) return;
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS vodafone_payments (
          payment_id TEXT PRIMARY KEY,
          receiver_phone TEXT NOT NULL,
          user_phone TEXT,
          plan_key TEXT NOT NULL,
          amount INTEGER NOT NULL DEFAULT 0,
          sender_phone TEXT NOT NULL,
          ref_code TEXT,
          status TEXT NOT NULL DEFAULT 'pending_review',
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS user_subscriptions (
          phone TEXT PRIMARY KEY,
          name TEXT,
          plan_key TEXT NOT NULL DEFAULT 'free',
          expires_at TEXT,
          updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS user_gifts (
          id TEXT PRIMARY KEY,
          phone TEXT NOT NULL,
          gift_type TEXT NOT NULL,
          gift_value TEXT NOT NULL,
          reason TEXT,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`),
      ]);
    }

    if (url.pathname === "/admin" && request.method === "GET") {
      const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>إدارة كُورڤاكس - Koorvax</title>
  <style>
    :root{--bg:#090d16;--card:#101726;--border:#243049;--text:#f1f5f9;--muted:#94a3b8;--gold:#e0b020;--gold2:#b8890b}
    *{box-sizing:border-box}
    body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px}
    .wrap{max-width:560px;margin:0 auto;display:grid;gap:14px}
    .card{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:18px}
    .title{margin:0 0 6px;font-size:20px;font-weight:800}
    .sub{margin:0 0 14px;color:var(--muted);font-size:13px;line-height:1.6}
    .row{display:grid;gap:10px}
    input,select{width:100%;padding:13px 14px;border-radius:12px;border:1px solid #2b3854;background:#0b111d;color:var(--text);font-size:14px;outline:none}
    input:focus,select:focus{border-color:var(--gold)}
    .btn-gold{background:linear-gradient(180deg,var(--gold),var(--gold2));color:#111827;border:none;border-radius:12px;padding:12px 20px;font-weight:800;font-size:15px;cursor:pointer;justify-self:end}
    .btn-dark{background:#182236;color:var(--text);border:1px solid #304163;border-radius:10px;padding:9px 12px;font-weight:700;font-size:13px;cursor:pointer}
    .btn-ok{background:#065f46;color:#ecfdf5;border:none;border-radius:8px;padding:7px 12px;font-weight:700;cursor:pointer}
    .btn-no{background:#7f1d1d;color:#fef2f2;border:none;border-radius:8px;padding:7px 12px;font-weight:700;cursor:pointer}
    .top-bar{display:flex;gap:8px;align-items:center}
    .req-item{border:1px solid #25334e;background:#0c1322;border-radius:12px;padding:12px;margin-top:10px;display:grid;gap:6px;font-size:13px}
    .req-actions{display:flex;gap:8px;margin-top:4px}
    .status{font-size:13px;color:var(--muted);white-space:pre-wrap;margin-top:8px}
    .ok-txt{color:#34d399;font-weight:700}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="top-bar">
        <input id="secret" type="password" placeholder="مفتاح المسؤول (ADMIN_SECRET)" />
        <button class="btn-dark" onclick="refreshAll()">تحديث</button>
      </div>
      <div id="requestsBox" class="status">مفيش طلبات جديدة ✓</div>
    </div>

    <div class="card">
      <h2 class="title">🎁 إهداء اشتراك مجاني</h2>
      <p class="sub">للعروض أو التعويض أو التجربة. العميل لازم يكون مسجّل في المنصة الأول.</p>
      <div class="row">
        <input id="giftPhone" type="tel" placeholder="010xxxxxxxx رقم موبايل العميل" />
        <select id="giftPlan">
          <option value="free">باقة الفرد / العامل العادي</option>
          <option value="starter">البداية (150 ج)</option>
          <option value="growth">النمو (250 ج)</option>
          <option value="business">الأعمال ⭐ (350 ج)</option>
          <option value="enterprise">الشركات (600 ج)</option>
          <option value="vip">VIP غير محدود 👑 (950 ج)</option>
        </select>
        <input id="giftDays" type="number" min="1" value="7" placeholder="عدد الأيام" />
        <button class="btn-gold" onclick="sendFreeGift()">إهداء الاشتراك</button>
      </div>
      <div id="giftMsg" class="status"></div>
    </div>

    <div class="card">
      <h2 class="title">⚡ تفعيل اشتراك مدفوع (فودافون كاش)</h2>
      <p class="sub">بعد مراجعة التحويل على ${VODAFONE_CASH}، فعّل الباقة للعميل مباشرة.</p>
      <div class="row">
        <input id="actPhone" type="tel" placeholder="010xxxxxxxx رقم موبايل العميل" />
        <select id="actPlan">
          <option value="starter">البداية (150 ج)</option>
          <option value="growth">النمو (250 ج)</option>
          <option value="business" selected>الأعمال ⭐ (350 ج)</option>
          <option value="enterprise">الشركات (600 ج)</option>
          <option value="vip">VIP غير محدود 👑 (950 ج)</option>
          <option value="free">المجانية</option>
        </select>
        <input id="actDays" type="number" min="1" value="30" placeholder="مدة الاشتراك بالأيام" />
        <button class="btn-dark" onclick="activatePaid()">تفعيل الباقة</button>
      </div>
      <div id="actMsg" class="status"></div>
    </div>
  </div>

<script>
const secretEl = document.getElementById('secret');
secretEl.value = localStorage.getItem('koorvax_secret') || '';
secretEl.addEventListener('change', () => localStorage.setItem('koorvax_secret', secretEl.value.trim()));

function headers() {
  return { 'Content-Type': 'application/json', 'X-Admin-Secret': secretEl.value.trim() };
}

async function refreshAll() {
  const box = document.getElementById('requestsBox');
  if (!secretEl.value.trim()) {
    box.textContent = 'اكتب ADMIN_SECRET الأول لعرض الطلبات.';
    return;
  }
  const res = await fetch('/api/admin/payments?status=pending_review', { headers: headers() });
  const data = await res.json();
  if (!data.ok) {
    box.textContent = data.error || 'تعذر تحميل الطلبات';
    return;
  }
  const list = data.payments || [];
  if (!list.length) {
    box.innerHTML = '<span class="ok-txt">مفيش طلبات جديدة ✓</span>';
    return;
  }
  box.innerHTML = list.map(p => \`
    <div class="req-item">
      <div><strong>\${p.payment_id}</strong> — \${p.plan_key} (\${p.amount} ج)</div>
      <div>رقم العميل: \${p.user_phone || '-'} | المحوّل منه: \${p.sender_phone || '-'}</div>
      <div class="req-actions">
        <button class="btn-ok" onclick="approveReq('\${p.payment_id}','\${p.user_phone || p.sender_phone}','\${p.plan_key}')">تفعيل وتأكيد</button>
        <button class="btn-no" onclick="rejectReq('\${p.payment_id}')">رفض</button>
      </div>
    </div>
  \`).join('');
}

async function approveReq(paymentId, phone, planKey) {
  const res = await fetch('/api/admin/activate-plan', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ paymentId, phone, planKey, days: 30 })
  });
  const data = await res.json();
  document.getElementById('actMsg').textContent = data.message || data.error || '';
  refreshAll();
}

async function rejectReq(paymentId) {
  const res = await fetch('/api/admin/reject-payment', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ paymentId })
  });
  const data = await res.json();
  document.getElementById('actMsg').textContent = data.message || data.error || '';
  refreshAll();
}

async function sendFreeGift() {
  const phone = document.getElementById('giftPhone').value.trim();
  const planKey = document.getElementById('giftPlan').value;
  const days = Number(document.getElementById('giftDays').value || 7);
  const res = await fetch('/api/admin/gift', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      phone,
      giftType: 'temp_upgrade',
      giftValue: String(days),
      planKey,
      reason: 'إهداء اشتراك مجاني',
      requireRegistered: true
    })
  });
  const data = await res.json();
  document.getElementById('giftMsg').textContent = data.message || data.error || '';
}

async function activatePaid() {
  const phone = document.getElementById('actPhone').value.trim();
  const planKey = document.getElementById('actPlan').value;
  const days = Number(document.getElementById('actDays').value || 30);
  const res = await fetch('/api/admin/activate-plan', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ phone, planKey, days })
  });
  const data = await res.json();
  document.getElementById('actMsg').textContent = data.message || data.error || '';
}

refreshAll();
</script>
</body>
</html>`;
      return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (url.pathname === "/") {
      return jsonRes({
        ok: true,
        brand: BRAND,
        vodafoneCash: VODAFONE_CASH,
        adminUrl: `${url.origin}/admin`,
        dbBound: Boolean(env.DB),
        adminConfigured: Boolean(env.ADMIN_SECRET),
      });
    }

    if (url.pathname === "/api/health") {
      return jsonRes({ status: "ok", brand: BRAND, dbBound: Boolean(env.DB), adminConfigured: Boolean(env.ADMIN_SECRET) });
    }

    if (url.pathname === "/api/plans") {
      return jsonRes({ brand: BRAND, paymentMethod: "vodafone_cash", vodafoneCashReceiver: VODAFONE_CASH, plans: PLAN_LIMITS });
    }

    if (url.pathname === "/api/subscription" && request.method === "GET") {
      const phone = (url.searchParams.get("phone") || "").trim();
      if (!phone) return jsonRes({ ok: false, error: "رقم الهاتف مطلوب" }, 400);
      if (!env.DB) return jsonRes({ ok: true, phone, planKey: "free", expiresAt: null, gifts: [] });
      await ensureAdminTables();
      const sub = await env.DB.prepare("SELECT phone, name, plan_key, expires_at, updated_at FROM user_subscriptions WHERE phone = ?").bind(phone).first();
      const giftsRows = await env.DB.prepare("SELECT id, gift_type, gift_value, reason, created_at FROM user_gifts WHERE phone = ? ORDER BY created_at DESC LIMIT 20").bind(phone).all();
      let planKey = sub?.plan_key || "free";
      const expiresAt = sub?.expires_at || null;
      if (expiresAt && new Date(expiresAt).getTime() < Date.now()) planKey = "free";
      return jsonRes({ ok: true, phone, name: sub?.name || null, planKey, planInfo: PLAN_LIMITS[planKey] || PLAN_LIMITS.free, expiresAt, gifts: giftsRows.results || [] });
    }

    if (url.pathname === "/api/payments/vodafone" && request.method === "POST") {
      const body = await request.json();
      const paymentId = "VF-" + Date.now();
      const record = {
        paymentId,
        receiver: VODAFONE_CASH,
        planKey: body.planKey || "starter",
        amount: Number(body.amount || 0),
        senderPhone: String(body.senderPhone || ""),
        refCode: body.refCode || null,
        userPhone: body.user?.phone || body.phone || null,
        status: "pending_review",
      };
      if (env.DB) {
        await ensureAdminTables();
        await env.DB.prepare(
          `INSERT INTO vodafone_payments (payment_id, receiver_phone, user_phone, plan_key, amount, sender_phone, ref_code, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(record.paymentId, record.receiver, record.userPhone, record.planKey, record.amount, record.senderPhone, record.refCode, record.status).run();
      }
      return jsonRes({ ok: true, paymentId, receiver: VODAFONE_CASH, message: `تم استلام إشعار التحويل (${paymentId}) وسيتم مراجعته.` });
    }

    if (url.pathname === "/api/admin/payments" && request.method === "GET") {
      if (!isAdmin(request)) return jsonRes({ ok: false, error: "غير مصرح" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      const status = url.searchParams.get("status");
      const rows = status
        ? await env.DB.prepare("SELECT * FROM vodafone_payments WHERE status = ? ORDER BY created_at DESC LIMIT 100").bind(status).all()
        : await env.DB.prepare("SELECT * FROM vodafone_payments ORDER BY created_at DESC LIMIT 100").all();
      return jsonRes({ ok: true, payments: rows.results || [] });
    }

    if (url.pathname === "/api/admin/reject-payment" && request.method === "POST") {
      const body = await request.json();
      if (!isAdmin(request, body)) return jsonRes({ ok: false, error: "غير مصرح" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await env.DB.prepare("UPDATE vodafone_payments SET status = 'rejected' WHERE payment_id = ?").bind(String(body.paymentId || "")).run();
      return jsonRes({ ok: true, message: "تم رفض الطلب." });
    }

    if (url.pathname === "/api/admin/activate-plan" && request.method === "POST") {
      const body = await request.json();
      if (!isAdmin(request, body)) return jsonRes({ ok: false, error: "غير مصرح" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await ensureAdminTables();
      const phone = String(body.phone || "").trim();
      const planKey = String(body.planKey || "free").trim();
      const days = Number(body.days ?? 30);
      if (!phone || !PLAN_LIMITS[planKey]) return jsonRes({ ok: false, error: "بيانات غير مكتملة" }, 400);
      const expiresAt = planKey === "free" || days <= 0 ? null : new Date(Date.now() + days * 86400000).toISOString();
      await env.DB.prepare(
        `INSERT INTO user_subscriptions (phone, plan_key, expires_at, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(phone) DO UPDATE SET plan_key = excluded.plan_key, expires_at = excluded.expires_at, updated_at = CURRENT_TIMESTAMP`
      ).bind(phone, planKey, expiresAt).run();
      if (body.paymentId) {
        await env.DB.prepare("UPDATE vodafone_payments SET status = 'approved' WHERE payment_id = ?").bind(String(body.paymentId)).run();
      }
      return jsonRes({ ok: true, message: `تم تفعيل الباقة للرقم ${phone}` });
    }

    if (url.pathname === "/api/admin/gift" && request.method === "POST") {
      const body = await request.json();
      if (!isAdmin(request, body)) return jsonRes({ ok: false, error: "غير مصرح" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await ensureAdminTables();
      const phone = String(body.phone || "").trim();
      if (!phone) return jsonRes({ ok: false, error: "رقم الموبايل مطلوب" }, 400);

      if (body.requireRegistered) {
        const existing = await env.DB.prepare("SELECT phone FROM user_subscriptions WHERE phone = ?").bind(phone).first();
        if (!existing) {
          return jsonRes({ ok: false, error: "العميل لازم يكون مسجّل في المنصة الأول." }, 400);
        }
      }

      const planKey = body.planKey && PLAN_LIMITS[body.planKey] ? body.planKey : "free";
      const addDays = Math.max(1, Number(body.giftValue) || 7);
      const giftId = "GIFT-" + Date.now();
      await env.DB.prepare("INSERT INTO user_gifts (id, phone, gift_type, gift_value, reason) VALUES (?, ?, ?, ?, ?)").bind(giftId, phone, "temp_upgrade", String(addDays), String(body.reason || "إهداء اشتراك مجاني")).run();

      const current = await env.DB.prepare("SELECT expires_at FROM user_subscriptions WHERE phone = ?").bind(phone).first();
      const base = current?.expires_at && new Date(current.expires_at).getTime() > Date.now() ? new Date(current.expires_at).getTime() : Date.now();
      const newExpires = new Date(base + addDays * 86400000).toISOString();
      await env.DB.prepare(
        `INSERT INTO user_subscriptions (phone, plan_key, expires_at, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(phone) DO UPDATE SET plan_key = excluded.plan_key, expires_at = excluded.expires_at, updated_at = CURRENT_TIMESTAMP`
      ).bind(phone, planKey, newExpires).run();

      return jsonRes({ ok: true, giftId, message: `تم إهداء ${addDays} أيام للرقم ${phone}` });
    }

    return jsonRes({ error: "المسار غير موجود" }, 404);
  },
};

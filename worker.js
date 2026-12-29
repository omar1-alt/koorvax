export default {
  async fetch(request, env) {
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
      free: { name: "باقة الفرد / العامل العادي", price: 0, maxSites: 1, maxWorkers: 2 },
      starter: { name: "البداية", price: 150, maxSites: 3, maxWorkers: 10 },
      growth: { name: "النمو", price: 250, maxSites: 6, maxWorkers: 25 },
      business: { name: "الأعمال ⭐", price: 350, maxSites: 12, maxWorkers: 60 },
      enterprise: { name: "الشركات", price: 600, maxSites: 30, maxWorkers: 150 },
      vip: { name: "VIP غير محدود 👑", price: 950, maxSites: -1, maxWorkers: -1 },
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const jsonRes = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: corsHeaders });

    function normalizePhone(raw) {
      const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
      let s = String(raw || "").replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)));
      s = s.replace(/[^\d]/g, "");
      if (s.startsWith("0020")) s = s.slice(4);
      else if (s.startsWith("20") && s.length === 12) s = s.slice(2);
      return s;
    }

    function isAdmin(request, body = null) {
      const secret = (env.ADMIN_SECRET || "").trim();
      if (secret.length < 6) return false;
      const headerSecret = (request.headers.get("X-Admin-Secret") || "").trim();
      const querySecret = (url.searchParams.get("secret") || "").trim();
      const bodySecret = (body && body.secret ? String(body.secret) : "").trim();
      return headerSecret === secret || querySecret === secret || bodySecret === secret;
    }

    async function ensureTables() {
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
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS user_data (
          phone TEXT PRIMARY KEY,
          sites_json TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )`),
      ]);
    }

    if (url.pathname === "/admin" && request.method === "GET") {
      const defaultApi = url.origin;
      const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>مراجعة طلبات الاشتراك</title>
  <style>
    :root{
      --bg:#090d16;
      --card:#101726;
      --input:#0b111d;
      --border:#222f4a;
      --text:#f1f5f9;
      --muted:#9aa7bd;
      --gold1:#e5b826;
      --gold2:#c2920c;
      --ok:#34d399;
      --err:#f87171;
    }
    *{box-sizing:border-box}
    body{
      margin:0;
      background:var(--bg);
      color:var(--text);
      font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
      padding:16px;
    }
    .wrap{max-width:520px;margin:0 auto;display:grid;gap:16px}
    .card{
      background:var(--card);
      border:1px solid var(--border);
      border-radius:20px;
      padding:20px;
    }
    .h{
      margin:0 0 8px;
      font-size:21px;
      font-weight:800;
      display:flex;
      align-items:center;
      gap:8px;
    }
    .desc{
      margin:0 0 16px;
      color:var(--muted);
      font-size:13.5px;
      line-height:1.65;
    }
    .stack{display:grid;gap:12px}
    input,select{
      width:100%;
      padding:14px 15px;
      border-radius:14px;
      border:1px solid #293856;
      background:var(--input);
      color:var(--text);
      font-size:15px;
      outline:none;
    }
    input::placeholder{color:#64748b}
    input:focus,select:focus{border-color:var(--gold1)}
    .actions-end{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:2px}
    .btn-gold{
      background:linear-gradient(180deg,var(--gold1),var(--gold2));
      color:#111827;
      border:none;
      border-radius:14px;
      padding:12px 22px;
      font-size:15px;
      font-weight:800;
      cursor:pointer;
    }
    .btn-ok{background:#065f46;color:#ecfdf5;border:none;border-radius:10px;padding:8px 14px;font-weight:700;cursor:pointer}
    .btn-no{background:#7f1d1d;color:#fef2f2;border:none;border-radius:10px;padding:8px 14px;font-weight:700;cursor:pointer}
    .status{
      margin-top:12px;
      font-size:13.5px;
      color:var(--muted);
      white-space:pre-wrap;
    }
    .ok{color:var(--ok);font-weight:700}
    .err{color:var(--err);font-weight:700}
    .req{
      border:1px solid #263552;
      background:#0b111d;
      border-radius:14px;
      padding:12px;
      margin-top:10px;
      font-size:13px;
      display:grid;
      gap:6px;
    }
    .req-btns{display:flex;gap:8px;margin-top:4px}
    .hidden{display:none}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1 class="h">🔐 مراجعة طلبات الاشتراك</h1>
      <p class="desc">الصفحة دي ماتحتويش أي سر. كلمة الأدمن بتتكتب هنا وتتحفظ في متصفحك أنت بس.</p>
      <div class="stack">
        <input id="apiUrl" type="url" value="${defaultApi}" placeholder="https://koorvax.on2006ar.workers.dev" />
        <input id="adminSecret" type="password" autocomplete="current-password" placeholder="كلمة سر المسؤول (ADMIN_SECRET)" />
        <div class="actions-end">
          <button id="saveBtn" class="btn-gold" type="button" onclick="saveAndRefresh()">حفظ وتحديث الطلبات</button>
        </div>
      </div>
      <div id="requestsStatus" class="status">مفيش طلبات جديدة ✓</div>
      <div id="requestsList"></div>
    </div>

    <div class="card">
      <h2 class="h">🎁 إهداء اشتراك مجاني</h2>
      <p class="desc">للعروض أو التعويض أو التجربة. العميل لازم يكون مسجّل في المنصة الأول.</p>
      <div class="stack">
        <input id="giftPhone" type="tel" placeholder="010xxxxxxxx رقم موبايل العميل" />
        <select id="giftPlan">
          <option value="free" selected>باقة الفرد / العامل العادي</option>
          <option value="starter">البداية — 150 ج</option>
          <option value="growth">النمو — 250 ج</option>
          <option value="business">الأعمال ⭐ — 350 ج</option>
          <option value="enterprise">الشركات — 600 ج</option>
          <option value="vip">VIP غير محدود 👑 — 950 ج</option>
        </select>
        <input id="giftDays" type="number" min="1" value="7" placeholder="عدد الأيام" />
        <div class="actions-end">
          <button class="btn-gold" type="button" onclick="sendGift()">إهداء الاشتراك</button>
        </div>
      </div>
      <div id="giftStatus" class="status"></div>
    </div>

    <div class="card hidden" id="manualCard">
      <h2 class="h">⚡ تفعيل اشتراك يدوي</h2>
      <p class="desc">تفعيل مباشر للعميل بعد التحقق من التحويل على ${VODAFONE_CASH}.</p>
      <div class="stack">
        <input id="actPhone" type="tel" placeholder="010xxxxxxxx رقم موبايل العميل" />
        <select id="actPlan">
          <option value="starter">البداية — 150 ج</option>
          <option value="growth">النمو — 250 ج</option>
          <option value="business" selected>الأعمال ⭐ — 350 ج</option>
          <option value="enterprise">الشركات — 600 ج</option>
          <option value="vip">VIP غير محدود 👑 — 950 ج</option>
        </select>
        <input id="actDays" type="number" min="1" value="30" placeholder="عدد الأيام" />
        <div class="actions-end">
          <button class="btn-gold" type="button" onclick="activateManual()">تفعيل الباقة</button>
        </div>
      </div>
      <div id="actStatus" class="status"></div>
    </div>
  </div>

<script>
const apiEl = document.getElementById("apiUrl");
const secretEl = document.getElementById("adminSecret");

apiEl.value = localStorage.getItem("koorvax_admin_api") || "${defaultApi}";
secretEl.value = localStorage.getItem("koorvax_admin_secret") || "";

function getApiBase() {
  return (apiEl.value || "${defaultApi}").trim().replace(/\\/+$/, "");
}
function getHeaders() {
  return {
    "Content-Type": "application/json",
    "X-Admin-Secret": (secretEl.value || "").trim()
  };
}
function setStatus(id, text, cls = "") {
  const el = document.getElementById(id);
  el.className = "status " + cls;
  el.textContent = text;
}

async function saveAndRefresh() {
  localStorage.setItem("koorvax_admin_api", getApiBase());
  localStorage.setItem("koorvax_admin_secret", (secretEl.value || "").trim());
  await loadRequests();
}

async function loadRequests() {
  const listEl = document.getElementById("requestsList");
  listEl.innerHTML = "";
  const secret = (secretEl.value || "").trim();
  if (!secret) {
    setStatus("requestsStatus", "اكتب كلمة سر المسؤول ثم اضغط «حفظ وتحديث الطلبات».");
    return;
  }
  setStatus("requestsStatus", "جاري التحميل...");
  try {
    const res = await fetch(getApiBase() + "/api/admin/payments?status=pending_review", {
      headers: getHeaders()
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      document.getElementById("manualCard").classList.add("hidden");
      setStatus("requestsStatus", data.error || "تعذر التحقق من الصلاحية.", "err");
      return;
    }
    document.getElementById("manualCard").classList.remove("hidden");
    const rows = data.payments || [];
    if (!rows.length) {
      setStatus("requestsStatus", "مفيش طلبات جديدة ✓", "ok");
      return;
    }
    setStatus("requestsStatus", "الطلبات المعلقة (" + rows.length + "):");
    listEl.innerHTML = rows.map(p => \`
      <div class="req">
        <div><strong>\${p.payment_id}</strong> — \${p.plan_key} (\${p.amount} ج)</div>
        <div>رقم العميل: \${p.user_phone || "-"} | المحوّل منه: \${p.sender_phone || "-"}</div>
        <div class="req-btns">
          <button class="btn-ok" type="button" onclick="approvePayment('\${p.payment_id}','\${p.user_phone || p.sender_phone}','\${p.plan_key}')">تفعيل وتأكيد</button>
          <button class="btn-no" type="button" onclick="rejectPayment('\${p.payment_id}')">رفض</button>
        </div>
      </div>
    \`).join("");
  } catch (e) {
    setStatus("requestsStatus", "تعذر الاتصال بالسيرفر.", "err");
  }
}

async function approvePayment(paymentId, phone, planKey) {
  const res = await fetch(getApiBase() + "/api/admin/activate-plan", {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ paymentId, phone, planKey, days: 30 })
  });
  const data = await res.json();
  setStatus("requestsStatus", data.message || data.error || "تم.", data.ok ? "ok" : "err");
  await loadRequests();
}

async function rejectPayment(paymentId) {
  const res = await fetch(getApiBase() + "/api/admin/reject-payment", {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ paymentId })
  });
  const data = await res.json();
  setStatus("requestsStatus", data.message || data.error || "تم.", data.ok ? "ok" : "err");
  await loadRequests();
}

async function sendGift() {
  const phone = document.getElementById("giftPhone").value.trim();
  const planKey = document.getElementById("giftPlan").value;
  const days = Number(document.getElementById("giftDays").value || 7);
  if (!phone) {
    setStatus("giftStatus", "أدخل رقم موبايل العميل.", "err");
    return;
  }
  const res = await fetch(getApiBase() + "/api/admin/gift", {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      phone,
      giftType: "temp_upgrade",
      giftValue: String(days),
      planKey,
      reason: "إهداء اشتراك مجاني",
      requireRegistered: true
    })
  });
  const data = await res.json();
  setStatus("giftStatus", data.message || data.error || "تم.", data.ok ? "ok" : "err");
}

async function activateManual() {
  const phone = document.getElementById("actPhone").value.trim();
  const planKey = document.getElementById("actPlan").value;
  const days = Number(document.getElementById("actDays").value || 30);
  if (!phone) {
    setStatus("actStatus", "أدخل رقم موبايل العميل.", "err");
    return;
  }
  const res = await fetch(getApiBase() + "/api/admin/activate-plan", {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ phone, planKey, days })
  });
  const data = await res.json();
  setStatus("actStatus", data.message || data.error || "تم.", data.ok ? "ok" : "err");
}

if (secretEl.value.trim()) {
  loadRequests();
}
</script>
</body>
</html>`;
      return new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }

    if (url.pathname === "/api/health") {
      const secret = (env.ADMIN_SECRET || "").trim();
      return jsonRes({ status: "ok", brand: BRAND, dbBound: Boolean(env.DB), adminConfigured: secret.length >= 6 });
    }

    if (url.pathname === "/api/plans") {
      return jsonRes({ brand: BRAND, paymentMethod: "vodafone_cash", vodafoneCashReceiver: VODAFONE_CASH, plans: PLAN_LIMITS });
    }

    if (url.pathname === "/api/sync" && request.method === "GET") {
      const phone = normalizePhone(url.searchParams.get("phone"));
      if (!phone) return jsonRes({ ok: false, error: "رقم الهاتف مطلوب" }, 400);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await ensureTables();
      const row = await env.DB.prepare("SELECT sites_json, updated_at FROM user_data WHERE phone = ?").bind(phone).first();
      return jsonRes({
        ok: true,
        phone,
        sites: row ? JSON.parse(row.sites_json || "[]") : [],
        updatedAt: row?.updated_at || null
      });
    }

    if (url.pathname === "/api/sync" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const phone = normalizePhone(body.phone);
      if (!phone) return jsonRes({ ok: false, error: "رقم الهاتف مطلوب" }, 400);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await ensureTables();
      const sitesJson = JSON.stringify(Array.isArray(body.sites) ? body.sites : []);
      await env.DB.prepare(
        `INSERT INTO user_data (phone, sites_json, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(phone) DO UPDATE SET sites_json = excluded.sites_json, updated_at = CURRENT_TIMESTAMP`
      ).bind(phone, sitesJson).run();
      return jsonRes({ ok: true, message: "تمت المزامنة السحابية ✓" });
    }

    if (url.pathname === "/api/subscription" && request.method === "GET") {
      const phone = normalizePhone(url.searchParams.get("phone"));
      if (!phone) return jsonRes({ ok: false, error: "رقم الهاتف مطلوب" }, 400);
      if (!env.DB) return jsonRes({ ok: true, phone, planKey: "free", expiresAt: null, gifts: [] });
      await ensureTables();
      const sub = await env.DB.prepare("SELECT phone, name, plan_key, expires_at, updated_at FROM user_subscriptions WHERE phone = ?").bind(phone).first();
      const giftsRows = await env.DB.prepare("SELECT id, gift_type, gift_value, reason, created_at FROM user_gifts WHERE phone = ? ORDER BY created_at DESC LIMIT 20").bind(phone).all();
      let planKey = sub?.plan_key || "free";
      const expiresAt = sub?.expires_at || null;
      if (expiresAt && new Date(expiresAt).getTime() < Date.now()) planKey = "free";
      return jsonRes({ ok: true, phone, name: sub?.name || null, planKey, planInfo: PLAN_LIMITS[planKey] || PLAN_LIMITS.free, expiresAt, gifts: giftsRows.results || [] });
    }

    if (url.pathname === "/api/payments/vodafone" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const userPhone = normalizePhone(body.user?.phone || body.phone);
      const senderPhone = normalizePhone(body.senderPhone);
      if (!senderPhone) return jsonRes({ ok: false, error: "الرقم المحوّل منه مطلوب" }, 400);
      const paymentId = "VF-" + Date.now();
      if (env.DB) {
        await ensureTables();
        await env.DB.prepare(
          `INSERT INTO vodafone_payments (payment_id, receiver_phone, user_phone, plan_key, amount, sender_phone, ref_code, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_review')`
        ).bind(paymentId, VODAFONE_CASH, userPhone || senderPhone, body.planKey || "starter", Number(body.amount || 0), senderPhone, body.refCode || null).run();
      }
      return jsonRes({ ok: true, paymentId, receiver: VODAFONE_CASH, message: "تم استلام إشعار التحويل وسيتم مراجعته." });
    }

    if (url.pathname === "/api/admin/payments" && request.method === "GET") {
      if (!isAdmin(request)) return jsonRes({ ok: false, error: "غير مصرح - كلمة سر المسؤول غير صحيحة" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await ensureTables();
      const status = url.searchParams.get("status");
      const rows = status
        ? await env.DB.prepare("SELECT * FROM vodafone_payments WHERE status = ? ORDER BY created_at DESC LIMIT 100").bind(status).all()
        : await env.DB.prepare("SELECT * FROM vodafone_payments ORDER BY created_at DESC LIMIT 100").all();
      return jsonRes({ ok: true, payments: rows.results || [] });
    }

    if (url.pathname === "/api/admin/reject-payment" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!isAdmin(request, body)) return jsonRes({ ok: false, error: "غير مصرح" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await env.DB.prepare("UPDATE vodafone_payments SET status = 'rejected' WHERE payment_id = ?").bind(String(body.paymentId || "")).run();
      return jsonRes({ ok: true, message: "تم رفض الطلب." });
    }

    if (url.pathname === "/api/admin/activate-plan" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!isAdmin(request, body)) return jsonRes({ ok: false, error: "غير مصرح" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await ensureTables();
      const phone = normalizePhone(body.phone);
      const planKey = String(body.planKey || "free").trim();
      const days = Number(body.days ?? 30);
      if (!phone || !PLAN_LIMITS[planKey]) return jsonRes({ ok: false, error: "رقم الموبايل أو الباقة غير صحيحة" }, 400);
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
      const body = await request.json().catch(() => ({}));
      if (!isAdmin(request, body)) return jsonRes({ ok: false, error: "غير مصرح" }, 401);
      if (!env.DB) return jsonRes({ ok: false, error: "DB غير مربوط" }, 400);
      await ensureTables();
      const phone = normalizePhone(body.phone);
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

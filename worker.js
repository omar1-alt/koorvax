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

    try {
      if (env.DB) {
        await env.DB.exec(`
          CREATE TABLE IF NOT EXISTS subscriptions (
            phone TEXT PRIMARY KEY,
            plan_key TEXT NOT NULL DEFAULT 'free',
            expires_at TEXT,
            gifts_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS payments (
            id TEXT PRIMARY KEY,
            phone TEXT NOT NULL,
            sender_phone TEXT,
            plan_key TEXT,
            amount INTEGER DEFAULT 0,
            ref_code TEXT,
            status TEXT DEFAULT 'pending_review',
            payload_json TEXT,
            created_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS user_sites (
            phone TEXT PRIMARY KEY,
            sites_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL
          );
        `);
      }

      if (url.pathname === '/api/health') {
        return json({ ok: true, service: 'koorvax-worker', db: Boolean(env.DB), time: new Date().toISOString() });
      }

      if (url.pathname === '/api/payments/vodafone' && request.method === 'POST') {
        const body = await request.json();
        const phone = normPhone(body.phone || body.user?.phone);
        const senderPhone = normPhone(body.senderPhone);
        if (!phone && !senderPhone) return json({ ok: false, message: 'رقم الهاتف مطلوب' }, 400);
        const id = 'PAY-' + Date.now();
        const now = new Date().toISOString();
        if (env.DB) {
          await env.DB.prepare(
            `INSERT INTO payments (id, phone, sender_phone, plan_key, amount, ref_code, status, payload_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending_review', ?7, ?8)`
          ).bind(
            id,
            phone || senderPhone,
            senderPhone,
            body.planKey || 'free',
            Number(body.amount || 0),
            String(body.refCode || ''),
            JSON.stringify(body),
            now
          ).run();
        }
        return json({ ok: true, id, message: 'تم استلام إشعار التحويل وهو قيد المراجعة.' });
      }

      if (url.pathname === '/api/subscription' && request.method === 'GET') {
        const phone = normPhone(url.searchParams.get('phone'));
        if (!phone) return json({ ok: false, message: 'phone مطلوب' }, 400);
        if (!env.DB) return json({ ok: true, phone, planKey: 'free', expiresAt: null, gifts: [] });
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
        if (!env.DB) return json({ ok: true, phone, sites: [] });
        const row = await env.DB.prepare('SELECT sites_json FROM user_sites WHERE phone = ?1').bind(phone).first();
        return json({ ok: true, phone, sites: row ? JSON.parse(row.sites_json || '[]') : [] });
      }

      if (url.pathname === '/api/sync' && request.method === 'POST') {
        const body = await request.json();
        const phone = normPhone(body.phone);
        if (!phone) return json({ ok: false, message: 'phone مطلوب' }, 400);
        const sites = Array.isArray(body.sites) ? body.sites : [];
        if (env.DB) {
          await env.DB.prepare(
            `INSERT INTO user_sites (phone, sites_json, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(phone) DO UPDATE SET sites_json = excluded.sites_json, updated_at = excluded.updated_at`
          ).bind(phone, JSON.stringify(sites), new Date().toISOString()).run();
        }
        return json({ ok: true, count: sites.length });
      }

      // Admin APIs
      const secret = request.headers.get('X-Admin-Secret') || url.searchParams.get('secret') || '';
      const isAdmin = env.ADMIN_SECRET && secret === env.ADMIN_SECRET;

      if (url.pathname.startsWith('/api/admin/')) {
        if (!isAdmin) return json({ ok: false, message: 'غير مصرح' }, 401);
        if (url.pathname === '/api/admin/payments' && request.method === 'GET') {
          const rows = env.DB ? (await env.DB.prepare('SELECT * FROM payments ORDER BY created_at DESC LIMIT 100').all()).results : [];
          return json({ ok: true, payments: rows });
        }
        if (url.pathname === '/api/admin/activate' && request.method === 'POST') {
          const body = await request.json();
          const phone = normPhone(body.phone);
          const planKey = body.planKey || 'free';
          const days = Number(body.days || 30);
          const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
          const existing = env.DB ? await env.DB.prepare('SELECT gifts_json FROM subscriptions WHERE phone = ?1').bind(phone).first() : null;
          const gifts = existing ? JSON.parse(existing.gifts_json || '[]') : [];
          if (body.gift) gifts.push({ note: String(body.gift), at: new Date().toISOString() });
          if (env.DB) {
            await env.DB.prepare(
              `INSERT INTO subscriptions (phone, plan_key, expires_at, gifts_json, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5)
               ON CONFLICT(phone) DO UPDATE SET plan_key = excluded.plan_key, expires_at = excluded.expires_at, gifts_json = excluded.gifts_json, updated_at = excluded.updated_at`
            ).bind(phone, planKey, expiresAt, JSON.stringify(gifts), new Date().toISOString()).run();
            if (body.paymentId) {
              await env.DB.prepare("UPDATE payments SET status = 'approved' WHERE id = ?1").bind(body.paymentId).run();
            }
          }
          return json({ ok: true, phone, planKey, expiresAt });
        }
      }

      if (url.pathname === '/admin') {
        return new Response(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Koorvax Admin</title><style>body{font-family:sans-serif;background:#0f172a;color:#f8fafc;padding:24px;max-width:900px;margin:auto}input,select,button{padding:10px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#fff;margin:4px 0}button{background:#10b981;color:#0f172a;font-weight:700;cursor:pointer}.card{background:#1e293b;padding:16px;border-radius:12px;margin:12px 0;border:1px solid #334155}</style></head><body><h2>لوحة إدارة كُورڤاكس (Koorvax)</h2><div class="card"><input id="sec" type="password" placeholder="ADMIN_SECRET"><button onclick="loadPayments()">تحميل الطلبات</button></div><div class="card"><h3>تفعيل باقة / إرسال هدية</h3><input id="phone" placeholder="رقم الهاتف"><select id="plan"><option value="free">free</option><option value="starter">starter</option><option value="growth">growth</option><option value="business">business</option><option value="enterprise">enterprise</option><option value="vip">vip</option></select><input id="days" type="number" value="30"><input id="gift" placeholder="هدية (اختياري)"><button onclick="activate()">تفعيل</button></div><div id="list"></div><script>
          const h = () => ({ 'Content-Type': 'application/json', 'X-Admin-Secret': document.getElementById('sec').value });
          async function loadPayments() {
            const r = await fetch('/api/admin/payments', { headers: h() });
            const d = await r.json();
            document.getElementById('list').innerHTML = (d.payments||[]).map(p => '<div class="card"><b>'+p.phone+'</b> — '+p.plan_key+' ('+p.amount+' ج) — '+p.status+' <button onclick="document.getElementById(\'phone\').value=\''+p.phone+'\';document.getElementById(\'plan\').value=\''+p.plan_key+'\'">اختيار</button></div>').join('') || (d.message||'لا يوجد');
          }
          async function activate() {
            const r = await fetch('/api/admin/activate', { method:'POST', headers: h(), body: JSON.stringify({ phone: phone.value, planKey: plan.value, days: Number(days.value), gift: gift.value }) });
            alert(JSON.stringify(await r.json()));
          }
        </script></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      return json({ ok: false, message: 'Not found' }, 404);
    } catch (err) {
      return json({ ok: false, message: err.message || 'Server error' }, 500);
    }
  }
};

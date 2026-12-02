// Inkday 알림 (웹 푸시)
// - pg_cron이 매분 x-cron-secret 헤더로 불러요 → 아침 계획 · 저녁 회고 · 블럭 시작 · 뽀모도로 끝 알림을 보내요.
// - 로그인한 사용자가 { mode: "test" } 로 부르면 그 사람 기기에 테스트 알림을 보내요.
// 비밀값(Supabase Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_CRON_SECRET
import webpush from "npm:web-push@3.6.7";
import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
webpush.setVapidDetails("https://mjnuguri.github.io/block6-planner/", Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const SLOTS = ["오전 1", "오전 2", "오후 1", "오후 2", "저녁 1", "저녁 2"];

type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };
type Msg = { title: string; body: string; url?: string; tag?: string };

// 그 사람 시간대의 오늘 날짜와 지금 시각(분)
function localNow(tz: string, d = new Date()) {
  let parts: Record<string, string> = {};
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).forEach(p => parts[p.type] = p.value);
  } catch { return localNow("Asia/Seoul", d); }
  return { day: `${parts.year}-${parts.month}-${parts.day}`, min: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}
const hm = (s: string) => { const m = String(s || "").match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
const addDay = (day: string, n: number) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// 시간 칸에서 시작 시각 읽기: "09:00-11:00", "9-11", "14:30", "9시"
function startMin(t: string) {
  t = String(t || "").trim();
  const m = t.match(/(\d{1,2}):(\d{2})/) || t.match(/^(\d{1,2})\s*[-~–]/) || t.match(/^(\d{1,2})\s*시/);
  if (!m) return -1;
  const h = Number(m[1]), mm = Number(m[2] && m[0].includes(":") ? m[2] : 0);
  return h < 24 && mm < 60 ? h * 60 + mm : -1;
}

async function sendTo(subs: Sub[], msg: Msg) {
  let ok = 0;
  await Promise.all(subs.map(async s => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 900, urgency: "high" });
      ok++; await admin.from("planner_push_subs").update({ last_ok: new Date().toISOString() }).eq("id", s.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("planner_push_subs").delete().eq("id", s.id);   // 구독이 끝난 기기
      else console.error("push fail", code, String((e as Error).message || e).slice(0, 200));
    }
  }));
  return ok;
}
// 같은 알림은 한 번만 (기록에 먼저 넣어 보고 이미 있으면 건너뜀)
async function once(user_id: string, key: string) {
  const { error } = await admin.from("planner_push_log").insert({ user_id, key });
  return !error;
}

async function runCron() {
  const { data: subs } = await admin.from("planner_push_subs").select("id,user_id,endpoint,p256dh,auth");
  if (!subs || !subs.length) return { users: 0, sent: 0 };
  const byUser = new Map<string, Sub[]>();
  (subs as Sub[]).forEach(s => { if (!byUser.has(s.user_id)) byUser.set(s.user_id, []); byUser.get(s.user_id)!.push(s); });
  const { data: prefsRows } = await admin.from("planner_notify").select("*").in("user_id", [...byUser.keys()]);
  const prefs = new Map((prefsRows || []).map(p => [p.user_id, p]));
  let sent = 0;
  for (const [uid, list] of byUser) {
    const P = prefs.get(uid) || { tz: "Asia/Seoul", am_on: true, am_time: "08:00", pm_on: true, pm_time: "21:30", blk_on: true, blk_lead: 5, pomo_on: true };
    const { day, min } = localNow(P.tz);
    const inWin = (t: number, w = 15) => t >= 0 && min >= t && min < t + w;
    const msgs: [string, Msg][] = [];
    if ((P.am_on && inWin(hm(P.am_time))) || (P.pm_on && inWin(hm(P.pm_time)))) {
      const { data: d } = await admin.from("planner_days").select("planned_at,reviewed_at").eq("user_id", uid).eq("day", day).maybeSingle();
      if (P.am_on && inWin(hm(P.am_time)) && !(d && d.planned_at))
        msgs.push([`am:${day}`, { title: "☀︎ 아침 계획 시간이에요", body: "오늘의 6블럭과 ★코어를 3분만에 정해요", url: `./#/?d=${day}&wiz=am`, tag: "am" }]);
      if (P.pm_on && inWin(hm(P.pm_time)) && !(d && d.reviewed_at))
        msgs.push([`pm:${day}`, { title: "☾ 저녁 회고 시간이에요", body: "블럭을 체크하고 오늘을 한 줄로 돌아봐요", url: `./#/?d=${day}&wiz=pm`, tag: "pm" }]);
    }
    if (P.blk_on || P.pomo_on) {
      const { data: blocks } = await admin.from("planner_blocks").select("id,day,slot,keyword,time_hint,status,sessions").eq("user_id", uid).in("day", [addDay(day, -1), day]).neq("keyword", "");
      for (const b of blocks || []) {
        if (P.blk_on && b.day === day && b.status === "todo") {
          const st = startMin(b.time_hint), lead = Number(P.blk_lead) || 0;
          if (st >= 0 && min >= st - lead && min < st + 5)
            msgs.push([`blk:${b.id}:${day}:${st}`, { title: `${lead && min < st ? `⏰ ${st - min}분 뒤` : "▶ 지금"} 시작 · ${b.keyword}`, body: `${SLOTS[b.slot] || ""} · ${b.time_hint}`, url: `./#/?d=${day}`, tag: `blk-${b.id}` }]);
        }
        if (P.pomo_on) for (const s of (Array.isArray(b.sessions) ? b.sessions : [])) {
          if (s && s.m === "pomo" && !s.e) {
            const L = Number(s.l) || 25, R = Number(s.r) || 5;   // 세션 길이 (집중·휴식 분)
            const end = Date.parse(s.s) + L * 60 * 1000, now = Date.now();
            if (now >= end && now < end + 10 * 60 * 1000)
              msgs.push([`pomo:${b.id}:${s.s}`, { title: `🍅 ${L}분 집중 끝!`, body: `${b.keyword} · ${R}분 쉬고 다음 라운드를 시작해요`, url: `./#/?d=${b.day}`, tag: "pomo" }]);
          }
        }
      }
    }
    for (const [key, msg] of msgs) if (await once(uid, key)) sent += await sendTo(list, msg);
  }
  // 오래된 기록 정리
  await admin.from("planner_push_log").delete().lt("sent_at", new Date(Date.now() - 3 * 864e5).toISOString());
  return { users: byUser.size, sent };
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const secret = Deno.env.get("PUSH_CRON_SECRET");
  if (secret && req.headers.get("x-cron-secret") === secret) {
    const body = await req.json().catch(() => ({}));
    if (body && body.probe) {   // 점검용: 암호화·전송 경로만 확인 (기록·DB 변경 없음)
      try {
        const r = await webpush.sendNotification({ endpoint: body.probe.endpoint, keys: { p256dh: body.probe.p256dh, auth: body.probe.auth } }, JSON.stringify({ title: "probe" }), { TTL: 60 });
        return json({ status: r.statusCode });
      } catch (e) { return json({ status: (e as { statusCode?: number }).statusCode ?? null, error: String((e as Error).message || e).slice(0, 300) }); }
    }
    try { return json(await runCron()); } catch (e) { console.error(e); return json({ error: String(e) }, 500); }
  }
  // 로그인 사용자: 테스트 알림
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = token ? await admin.auth.getUser(token) : { data: null };
  if (!u || !u.user) return json({ error: "로그인이 필요해요" }, 401);
  const { data: subs } = await admin.from("planner_push_subs").select("id,user_id,endpoint,p256dh,auth").eq("user_id", u.user.id);
  if (!subs || !subs.length) return json({ error: "알림을 켠 기기가 없어요" }, 400);
  const ok = await sendTo(subs as Sub[], { title: "🔔 Inkday 알림 테스트", body: "이렇게 알림이 와요. 잘 보이나요?", url: "./", tag: "test" });
  return json({ devices: subs.length, sent: ok });
});

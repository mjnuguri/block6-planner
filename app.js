// Inkday — 하루 6블럭 하이브리드 플래너 (아이폰·아이패드·맥 실시간 동기화)
import { Ink, attach, setShield, initShield, BRUSHES, TOKEN_HEX, colorCss, strokeSvg } from "./ink.js?v=11";

const CFG = window.MONEYBOOK_CONFIG || {};
const sb = CFG.supabaseUrl && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } }) : null;

const MARK = `<svg viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="22" fill="#F4EFE4"/><rect x="20" y="15" width="52" height="70" rx="8" fill="#FFFDF7"/><path d="M28 15h4v70h-4a8 8 0 0 1-8-8V23a8 8 0 0 1 8-8z" fill="#2F5D50"/><rect x="20" y="15" width="52" height="70" rx="8" fill="none" stroke="#22201C" stroke-width="3.5"/><path d="M40 33H63M40 43H63M40 53H58" stroke="#D5CAB5" stroke-width="3.2" stroke-linecap="round"/><path d="M39 67c3-7 6-7 8 0s5 7 9 0" stroke="#D9542F" stroke-width="3.4" stroke-linecap="round" fill="none"/><g transform="rotate(38 57 67)"><rect x="51.5" y="15" width="11" height="40" rx="3.5" fill="#22201C"/><rect x="51.5" y="47" width="11" height="7" fill="#D9542F"/><path d="M51.5 54h11L57 67z" fill="#22201C"/><path d="M57 59v5" stroke="#FFFDF7" stroke-width="1.2" stroke-linecap="round"/></g></svg>`;
const APP_NAME = "Inkday";

// ---------- 작은 도구 ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const ds = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const pd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addD = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ds(d); };
const monday = s => { const d = pd(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ds(d); };
const today = () => ds(new Date());
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
const WD = "일월화수목금토";
const SLOTS = ["오전 1", "오전 2", "오후 1", "오후 2", "저녁 1", "저녁 2"];
const PERIODS = [["오전", "☀︎"], ["오후", "◐"], ["저녁", "☾"]];
const TAGS = { core: "★ 코어", normal: "일반", rest: "휴식" };
const STS = { todo: "대기", doing: "진행중", done: "완료", moved: "내일로", skip: "못 함" };
const GOAL_COLORS = ["#E4572E", "#2E86AB", "#3BB273", "#F2A541", "#8E6CEF", "#E84A8A", "#17BEBB", "#7A8B99"];
const BLOCK_AR = 3.2, NOTE_AR = 0.72, FOCUS_AR = 11, MONTH_AR = 1.3;
const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };

function toast(msg){ const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2400); }

// ---------- 상태 ----------
const S = {
  user: null, local: false, ready: false,
  day: today(), view: "day",
  blocks: {},          // day → [row|null × 6]
  days: {},            // day → row
  goals: [],
  routines: [],
  subjects: [],        // 과목 · 시험
  books: [],           // PDF 교재
  pages: {},           // 교재 페이지 필기 id → row
  recalls: [],         // 간격 반복 복습
  wrongs: [],          // 오답노트
  quiz: null,          // 지금 푸는 퀴즈
  months: new Set(),   // 불러온 달 'YYYY-MM'
  goalYear: new Date().getMonth() >= 10 ? new Date().getFullYear() + 1 : new Date().getFullYear(),
  goalMonth: null,
  noteOpen: LS.get("b6:noteOpen", true),
  open: new Set(),     // 아이폰에서 펼친 블럭
  coach: null, coachBusy: false,
  sync: "idle",
};

// ---------- 레이아웃 (기기별) ----------
const FORCE = new URLSearchParams(location.search).get("layout");   // 점검용: ?layout=pad|phone|mac|mid
function layout(){
  if (FORCE) return FORCE;
  const w = innerWidth, h = innerHeight, coarse = matchMedia("(pointer:coarse)").matches;
  if (w < 760) return "phone";
  if (coarse) return w > h && w >= 1000 ? "pad" : "mid";
  return w >= 1180 ? "mac" : "mid";
}

// ---------- 테마 ----------
function setTheme(t){ document.documentElement.dataset.theme = t; LS.set("b6:theme", t); const m = $('meta[name="theme-color"]'); if (m) m.content = t === "dark" ? "#15161A" : "#F4EFE4"; }
setTheme(LS.get("b6:theme", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "paper"));

// ---------- 데이터 ----------
function blankBlock(day, slot){ return { id: uuid(), user_id: S.user ? S.user.id : null, day, slot, keyword: "", detail: "", time_hint: "", tag: "normal", status: "todo", goal_id: null, check_note: "", act_note: "", ink: {}, moved_to: null, routine_id: null, sessions: [], subject_id: null, units: 0, distractions: [] }; }
function blankDay(day){ return { user_id: S.user ? S.user.id : null, day, focus: "", inbox: [], note_text: "", note_ink: {}, ink: {}, month_ink: {}, review: "", mood: null, planned_at: null, reviewed_at: null, seeded: [] }; }
const dayBlocks = d => S.blocks[d] || (S.blocks[d] = [null, null, null, null, null, null]);
const ensureBlock = (d, i) => { const a = dayBlocks(d); return a[i] || (a[i] = blankBlock(d, i)); };
const ensureDay = d => S.days[d] || (S.days[d] = blankDay(d));

function ingest(table, row){
  if (!row) return;
  if (table === "planner_blocks") {
    const a = dayBlocks(row.day);
    for (let i = 0; i < 6; i++) if (a[i] && a[i].id === row.id) a[i] = null;
    a[row.slot] = row;
  } else if (table === "planner_days") S.days[row.day] = row;
  else if (table === "planner_goals") { const i = S.goals.findIndex(g => g.id === row.id); if (i >= 0) S.goals[i] = row; else S.goals.push(row); }
  else if (table === "planner_routines") { const i = S.routines.findIndex(g => g.id === row.id); if (i >= 0) S.routines[i] = row; else S.routines.push(row); }
  else if (table === "planner_wrongs") { const i = S.wrongs.findIndex(g => g.id === row.id); if (i >= 0) S.wrongs[i] = row; else S.wrongs.push(row); }
  else if (table === "planner_recalls") { const i = S.recalls.findIndex(g => g.id === row.id); if (i >= 0) S.recalls[i] = row; else S.recalls.push(row); }
  else if (table === "planner_books") { const i = S.books.findIndex(g => g.id === row.id); if (i >= 0) S.books[i] = row; else S.books.push(row); }
  else if (table === "planner_book_pages") S.pages[row.id] = row;
  else if (table === "planner_subjects") { const i = S.subjects.findIndex(g => g.id === row.id); if (i >= 0) S.subjects[i] = row; else S.subjects.push(row); }
}

// ---------- 동기화 모델 ----------
// BASE: 서버에 있다고 알고 있는 마지막 상태. 보낼 때는 BASE와 달라진 칸(필드)만 보내고,
// 필기는 '추가한 획 / 지운 획 id'만 보내 서버에서 합쳐요(planner_block_ink / planner_day_ink).
// 다른 기기 변경이 오면 3-way 병합: 내가 안 바꾼 칸은 서버 값, 내가 바꾼 칸은 내 값, 필기는 획 단위로 합침.
const DATA_F = {
  planner_blocks: ["slot", "keyword", "detail", "time_hint", "tag", "status", "goal_id", "check_note", "act_note", "moved_to", "routine_id", "sessions", "subject_id", "units", "distractions"],
  planner_days: ["focus", "inbox", "note_text", "review", "mood", "planned_at", "reviewed_at", "seeded"],
  planner_goals: ["level", "period", "parent_id", "title", "color", "target", "done", "sort"],
  planner_routines: ["keyword", "detail", "tag", "slot", "dows", "time_hint", "active", "sort"],
  planner_wrongs: ["subject_id", "block_id", "source", "kind", "q", "choices", "answer", "explain", "concept", "my_answer", "wrong_count", "streak", "status", "due", "last_at"],
  planner_recalls: ["subject_id", "block_id", "title", "note", "src_day", "stage", "due", "done", "history"],
  planner_books: ["subject_id", "title", "path", "pages", "size", "last_page", "page_ar", "sort", "bookmarks"],
  planner_book_pages: ["book_id", "page"],
  planner_subjects: ["session_min", "rest_min", "name", "color", "weekly_goal_min", "exam_name", "exam_date", "total_units", "unit_label", "done_units", "review_days", "active", "sort"],
};
const INK_F = { planner_blocks: ["ink"], planner_days: ["ink", "note_ink", "month_ink"], planner_goals: [], planner_routines: [], planner_subjects: [], planner_recalls: [], planner_wrongs: [], planner_books: [], planner_book_pages: ["ink"] };
const BASE = {};
const kOf = (table, row) => `${table}|${table === "planner_days" ? row.day : row.id}`;
const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const strokesOf = d => d && Array.isArray(d.strokes) ? d.strokes : [];
function inkDiff(base, cur){
  const b = new Set(strokesOf(base).map(s => s.id)), c = new Set(strokesOf(cur).map(s => s.id));
  return { add: strokesOf(cur).filter(s => !b.has(s.id)), del: [...b].filter(id => !c.has(id)) };
}
function inkApply(doc, add, del, ar){
  const d = new Set(del), out = strokesOf(doc).filter(s => !d.has(s.id)), ids = new Set(out.map(s => s.id));
  add.forEach(s => { if (!ids.has(s.id) && !d.has(s.id)) out.push(s); });
  return { v: 1, ar: (doc && doc.ar) || ar, strokes: out };
}
function rebase(table, remote, local, base){
  const out = clone(remote);
  DATA_F[table].forEach(f => { if (!same(local[f], base ? base[f] : undefined)) out[f] = clone(local[f]); });
  INK_F[table].forEach(f => { const { add, del } = inkDiff(base && base[f], local[f]); if (add.length || del.length) out[f] = inkApply(remote[f], add, del, (local[f] || {}).ar); });
  return out;
}
// 아직 서버에 없던 새 행은 '기본값'을 기준으로 비교 → 비어 있는 칸이 남의 내용을 덮어쓰지 않아요
function baseOf(table, e, row){
  if (e && e.base) return e.base;
  if (table === "planner_blocks") return { ...blankBlock(row.day, row.slot), id: row.id, ink: {} };
  if (table === "planner_days") return blankDay(row.day);
  return null;
}
function localOf(table, k, fallback){
  const [, id] = k.split("|");
  if (table === "planner_days") return S.days[id] || fallback;
  if (table === "planner_goals") return S.goals.find(g => g.id === id) || fallback;
  if (table === "planner_routines") return S.routines.find(g => g.id === id) || fallback;
  if (table === "planner_subjects") return S.subjects.find(g => g.id === id) || fallback;
  if (table === "planner_recalls") return S.recalls.find(g => g.id === id) || fallback;
  if (table === "planner_wrongs") return S.wrongs.find(g => g.id === id) || fallback;
  if (table === "planner_books") return S.books.find(g => g.id === id) || fallback;
  if (table === "planner_book_pages") return S.pages[id] || fallback;
  for (const a of Object.values(S.blocks)) for (const b of a) if (b && b.id === id) return b;
  return fallback;
}
// 서버에서 온 행 받아들이기 (불러오기 · 실시간 공통)
function ingestServer(table, r){
  const k = kOf(table, r), base = BASE[k];
  if (base && base.updated_at && r.updated_at && r.updated_at < base.updated_at) return false;   // 늦게 도착한 옛 값
  const e = OB[k];
  const local = e ? localOf(table, k, e.row) : null;
  BASE[k] = clone(r);
  if (e) { const merged = rebase(table, r, local, baseOf(table, e, local)); Object.assign(local, merged); ingest(table, local); e.base = BASE[k]; schedule(); }
  else if (table === "planner_blocks") { const cur = localOf(table, k, null); if (cur) { Object.keys(cur).forEach(f => delete cur[f]); Object.assign(cur, clone(r)); ingest(table, cur); } else ingest(table, clone(r)); }
  else if (table === "planner_days" && S.days[r.day]) { Object.assign(S.days[r.day], clone(r)); }
  else ingest(table, clone(r));
  return true;
}

// 이 기기에서만 쓰는 모드 (로그인 없이)
const LOCAL = {
  db: () => { const d = LS.get("b6:local", { blocks: {}, days: {}, goals: {} }); d.routines = d.routines || {}; d.subjects = d.subjects || {}; d.recalls = d.recalls || {}; d.wrongs = d.wrongs || {}; d.books = d.books || {}; d.book_pages = d.book_pages || {}; return d; },
  save(table, row){ const db = this.db(); const k = table.replace("planner_", ""); db[k][table === "planner_days" ? row.day : row.id] = row; LS.set("b6:local", db); },
  del(table, id){ const db = this.db(); delete db[table.replace("planner_", "")][id]; LS.set("b6:local", db); },
};

async function loadMonth(ym){
  if (S.months.has(ym)) return;
  S.months.add(ym);
  const [y, m] = ym.split("-").map(Number);
  const from = ds(new Date(y, m - 1, 1)), to = ds(new Date(y, m, 0));
  if (S.local) {
    const db = LOCAL.db();
    Object.values(db.blocks).filter(r => r.day >= from && r.day <= to).forEach(r => ingest("planner_blocks", r));
    Object.values(db.days).filter(r => r.day >= from && r.day <= to).forEach(r => ingest("planner_days", r));
    return;
  }
  const [b, d] = await Promise.all([
    sb.from("planner_blocks").select("*").gte("day", from).lte("day", to),
    sb.from("planner_days").select("*").gte("day", from).lte("day", to),
  ]);
  if (b.error || d.error) { S.months.delete(ym); throw new Error((b.error || d.error).message); }
  b.data.forEach(r => ingestServer("planner_blocks", r));
  d.data.forEach(r => ingestServer("planner_days", r));
  // 아직 서버에 없는(보내는 중인) 이 달의 행도 화면에 보여요
  Object.entries(OB).forEach(([k, e]) => { if (e.table !== "planner_goals" && e.row.day >= from && e.row.day <= to && !localOf(e.table, k, null)) ingest(e.table, e.row); });
}
async function loadAround(day){
  const mon = monday(day), sun = addD(mon, 6);
  const need = new Set([day.slice(0, 7), mon.slice(0, 7), sun.slice(0, 7), addD(day, 1).slice(0, 7), addD(day, -1).slice(0, 7), addD(today(), -7).slice(0, 7)]);
  await Promise.all([...need].map(loadMonth));
}
async function loadGoals(){
  if (S.local) { S.goals = Object.values(LOCAL.db().goals); return; }
  const { data, error } = await sb.from("planner_goals").select("*").order("sort").order("created_at");
  if (error) return;
  const ids = new Set(data.map(g => g.id));
  S.goals = S.goals.filter(g => ids.has(g.id) || OB[kOf("planner_goals", g)]);   // 다른 기기에서 지운 목표 정리
  data.forEach(r => ingestServer("planner_goals", r));
  Object.entries(OB).forEach(([k, e]) => { if (e.table === "planner_goals" && !S.goals.find(g => g.id === e.row.id)) S.goals.push(e.row); });
}

// ---------- 저장 (보낼 함) — 오프라인이어도 쌓아 두었다가 다시 보내요 ----------
const OB = LS.get("b6:outbox2", {});     // k → { table, row(마지막 내 값), base(그때 서버 값), at }
{ const old = LS.get("b6:outbox", null); if (old) { Object.entries(old).forEach(([k, e]) => { if (e && e.row && !OB[k]) OB[k] = { table: e.table, row: e.row, base: null, at: Date.now() }; }); LS.set("b6:outbox2", OB); try { localStorage.removeItem("b6:outbox"); } catch (x) {} } }
let flushT = null, obT = null;
const saveOB = () => { clearTimeout(obT); obT = setTimeout(() => LS.set("b6:outbox2", OB), 300); };
function schedule(ms = 650){ clearTimeout(flushT); flushT = setTimeout(flush, ms); }
function queue(table, row){
  clearTimeout(clT); clT = setTimeout(() => { paintStart(); paintStreak(); paintStrip(); }, 400);
  if (S.local) { LOCAL.save(table, { ...row, updated_at: new Date().toISOString() }); setSync("saved"); return; }
  const k = kOf(table, row);
  OB[k] = { table, row, base: OB[k] ? OB[k].base : (BASE[k] || null), at: Date.now() };
  saveOB(); setSync("saving"); schedule();
}
let flushing = false;
async function flush(){
  if (S.local || !S.user || flushing) return;
  const keys = Object.keys(OB); if (!keys.length) { setSync("saved"); return; }
  if (!navigator.onLine) { setSync("offline"); return; }
  flushing = true;
  let failed = false;
  // 목표 → 하루 → 블럭 순서 (블럭이 목표를 가리키니까)
  const order = { planner_goals: 0, planner_routines: 0, planner_subjects: 0, planner_recalls: 1, planner_wrongs: 1, planner_books: 0, planner_book_pages: 2, planner_days: 1, planner_blocks: 2 };
  keys.sort((a, b) => order[OB[a].table] - order[OB[b].table]);
  for (const k of keys) {
    const e = OB[k]; if (!e) continue;
    try { await sendOne(k, e); }
    catch (err) {
      if (e.table === "planner_blocks" && err && err.code === "23505") { try { await healBlock(k, e); } catch (x) { failed = true; } continue; }
      console.warn("sync", err); failed = true;
    }
  }
  flushing = false;
  saveOB();
  const left = Object.keys(OB).length;
  setSync(failed ? (navigator.onLine ? "error" : "offline") : left ? "saving" : "saved");
  if (left) schedule(failed ? 8000 : 400);
}
async function sendOne(k, e){
  const table = e.table, at = e.at;
  const row = localOf(table, k, e.row), base = baseOf(table, e, row), isNew = !e.base;
  const snap = clone(row);
  const fields = DATA_F[table].filter(f => !same(snap[f], base ? base[f] : undefined));
  const inks = INK_F[table].map(f => ({ f, ...inkDiff(base && base[f], snap[f]) })).filter(x => x.add.length || x.del.length);
  let updated = null;
  if (fields.length || isNew) {
    const p = { user_id: S.user.id };
    if (table === "planner_days") p.day = snap.day; else p.id = snap.id;
    if (table === "planner_blocks") { p.day = snap.day; p.slot = snap.slot; }
    fields.forEach(f => p[f] = snap[f]);
    const { data, error } = await sb.from(table).upsert(p, { onConflict: table === "planner_days" ? "user_id,day" : "id" }).select("updated_at").single();
    if (error) throw error;
    updated = data.updated_at;
  }
  for (const x of inks) {
    const ar = (snap[x.f] && snap[x.f].ar) || (table === "planner_blocks" ? BLOCK_AR : x.f === "note_ink" ? NOTE_AR : x.f === "month_ink" ? MONTH_AR : FOCUS_AR);
    const { data, error } = table === "planner_book_pages"
      ? await sb.rpc("planner_page_ink", { p_id: snap.id, p_book: snap.book_id, p_page: snap.page, p_add: x.add, p_del: x.del, p_ar: (snap.ink && snap.ink.ar) || 0.707 })
      : table === "planner_blocks"
      ? await sb.rpc("planner_block_ink", { p_id: snap.id, p_day: snap.day, p_slot: snap.slot, p_add: x.add, p_del: x.del, p_ar: ar })
      : await sb.rpc("planner_day_ink", { p_day: snap.day, p_field: x.f, p_add: x.add, p_del: x.del, p_ar: ar });
    if (error) throw error;
    updated = data || updated;
  }
  // 보낸 만큼 BASE를 앞으로
  const nb = clone(base) || {};
  if (table === "planner_days") nb.day = snap.day; else nb.id = snap.id;
  if (table === "planner_blocks") nb.day = snap.day;
  fields.forEach(f => nb[f] = clone(snap[f]));
  inks.forEach(x => nb[x.f] = inkApply(nb[x.f], x.add, x.del, (snap[x.f] || {}).ar));
  if (updated) nb.updated_at = updated;
  BASE[k] = nb;
  if (OB[k] && OB[k].at === at) delete OB[k]; else if (OB[k]) OB[k].base = nb;
}
// 두 기기가 같은 칸에 동시에 새 블럭을 만든 경우: 서버 쪽 블럭을 이어받아 내 내용을 합쳐요
async function healBlock(k, e){
  const row = localOf("planner_blocks", k, e.row);
  const { data } = await sb.from("planner_blocks").select("*").eq("day", row.day).eq("slot", row.slot).maybeSingle();
  if (!data || data.id === row.id) throw new Error("heal");
  delete OB[k];
  const merged = rebase("planner_blocks", data, row, baseOf("planner_blocks", e, row));
  Object.keys(row).forEach(f => delete row[f]); Object.assign(row, merged);
  const nk = kOf("planner_blocks", row);
  BASE[nk] = clone(data);
  OB[nk] = { table: "planner_blocks", row, base: BASE[nk], at: Date.now() };
  ingest("planner_blocks", row);
  if (S.view === "day" && row.day === S.day) paintBlocks();
}
async function delGoal(id){
  S.goals = S.goals.filter(g => g.id !== id);
  S.goals.forEach(g => { if (g.parent_id === id) { g.parent_id = null; queue("planner_goals", g); } });
  Object.values(S.blocks).forEach(a => a.forEach(b => { if (b && b.goal_id === id) b.goal_id = null; }));
  if (S.local) { LOCAL.del("planner_goals", id); return; }
  delete OB[`planner_goals|${id}`]; delete BASE[`planner_goals|${id}`]; saveOB();
  const { error } = await sb.from("planner_goals").delete().eq("id", id);
  if (error) toast("삭제하지 못했어요: " + error.message);
}
function setSync(s){ S.sync = s; const el = $("#sync"); if (!el) return; el.dataset.s = s; el.title = { idle: "", saving: "저장 중…", saved: "모든 기기에 저장됨", offline: "오프라인 · 연결되면 보낼게요", error: "저장 실패 · 다시 시도할게요" }[s] || ""; }
addEventListener("online", () => flush());

// ---------- 실시간 동기화 ----------
let channel = null;
function subscribe(){
  if (S.local || !sb || channel) return;
  channel = sb.channel("planner-" + S.user.id);
  ["planner_blocks", "planner_days", "planner_goals", "planner_routines", "planner_subjects", "planner_recalls", "planner_wrongs", "planner_books", "planner_book_pages"].forEach(table => channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${S.user.id}` }, p => onRemote(table, p)));
  channel.subscribe(st => { if (st === "SUBSCRIBED" && S.ready) refreshAll(); });   // 다시 연결되면 놓친 것 채우기
}
function onRemote(table, p){
  if (p.eventType === "DELETE") { if (table === "planner_goals" && p.old && p.old.id) { S.goals = S.goals.filter(g => g.id !== p.old.id); paintSoft(); } if (table === "planner_routines" && p.old && p.old.id) { S.routines = S.routines.filter(g => g.id !== p.old.id); if (S.modal === "routines") openModal(routinesHtml()); } if (table === "planner_subjects" && p.old && p.old.id) { S.subjects = S.subjects.filter(g => g.id !== p.old.id); paintSoft(); } if (table === "planner_recalls" && p.old && p.old.id) { S.recalls = S.recalls.filter(g => g.id !== p.old.id); paintRecall(); } if (table === "planner_wrongs" && p.old && p.old.id) { S.wrongs = S.wrongs.filter(g => g.id !== p.old.id); paintRecall(); } if (table === "planner_books" && p.old && p.old.id) { S.books = S.books.filter(g => g.id !== p.old.id); if (S.view === "books" && !S.bookId) paint(); } return; }
  const r = p.new; if (!r) return;
  if (!ingestServer(table, r)) return;
  if (table === "planner_blocks" && S.view === "day" && r.day === S.day) { paintBlocks(); return; }
  if (table === "planner_days" && S.view === "day" && r.day === S.day) { patchDay(); if (S.modal === "wiz") repaintWiz(); return; }
  if (table === "planner_routines") { if (S.modal === "routines" && !$(".mbox").contains(document.activeElement)) openModal(routinesHtml()); return; }
  if (table === "planner_recalls") { paintRecall(); return; }
  if (table === "planner_book_pages") { const el = document.querySelector(`.pg[data-pid="${r.id}"] .pg-sheet`); if (el && el._ink && !el._ink.busy()) el._ink.setDoc(S.pages[r.id].ink); return; }
  if (table === "planner_books") { if (S.view === "books" && !S.bookId) paint(); return; }
  if (table === "planner_wrongs") { paintRecall(); if (S.modal === "quiz" && S.quiz && S.quiz.st === "notes") openQuiz(); return; }
  if (table === "planner_subjects") { if (S.modal === "subjects") { if (!$(".mbox").contains(document.activeElement)) openModal(subjectsHtml()); paintDday(); return; } paintSoft(); return; }
  paintSoft();
}
async function refreshAll(){
  if (S.local || !S.user) return;
  const months = [...S.months]; S.months.clear();
  try { await Promise.all([loadGoals(), loadRoutines(), loadSubjects(), loadRecalls(), loadWrongs(), loadBooks(), ...months.map(loadMonth), loadAround(S.day)]); seedVisible(); paintSoft(); } catch (e) {}
}

// ---------- AI 코치 ----------
async function token(){ const { data } = await sb.auth.getSession(); return data.session && data.session.access_token; }
async function askCoach(tasks){
  if (S.local || !sb) { toast("AI 코치는 로그인하면 쓸 수 있어요"); return; }
  S.coachBusy = true; paintCoach();
  try {
    const mon = monday(S.day), wk = weekGoals(mon);
    const r = await fetch(CFG.supabaseUrl + "/functions/v1/ai", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await token(), apikey: CFG.supabaseAnonKey },
      body: JSON.stringify({ mode: "planner_coach", tasks, day: S.day, weekday: WD[pd(S.day).getDay()], focus: (S.days[S.day] || {}).focus || "",
        blocks: dayBlocks(S.day).map(b => b && { keyword: b.keyword, tag: b.tag, status: b.status }),
        goals: wk.map(g => ({ title: g.title, target: g.target, used: goalUse(g, mon).used })) }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "AI 코치가 응답하지 않았어요");
    S.coach = { ...j.result, tasks };
  } catch (e) { toast(e.message); }
  S.coachBusy = false; paintCoach();
}
function applyCoach(all){
  const c = S.coach; if (!c) return;
  const a = dayBlocks(S.day);
  c.blocks.forEach(s => {
    if (!s.keyword) return;
    const cur = a[s.slot];
    if (cur && cur.status === "done") return;
    if (!all && cur && cur.keyword.trim()) return;
    const row = ensureBlock(S.day, s.slot);
    Object.assign(row, { keyword: s.keyword, detail: s.detail || row.detail, tag: s.tag, time_hint: s.time_hint || row.time_hint });
    queue("planner_blocks", row);
  });
  if ((c.overflow || []).length) { const d = ensureDay(S.day); d.inbox = [...(d.inbox || []), ...c.overflow.map(t => ({ id: uuid().slice(0, 8), text: t, from: "AI" }))]; queue("planner_days", d); }
  closeModal(); toast("6블럭에 배분했어요"); paint();
  if (S.wizBack) { const w = S.wizBack; S.wizBack = null; S.wiz = w; S.modal = "wiz"; openModal(wizHtml()); $(".mbox").classList.add("wz"); }
}

// ---------- 블럭 동작 ----------
function setStatus(i, st){
  const row = ensureBlock(S.day, i);
  if (!row.keyword.trim() && st !== "todo") { toast("먼저 행동 키워드를 적어 주세요"); return; }
  if (st === "moved" && row.status !== "moved") { moveToTomorrow(row); return; }
  row.status = row.status === st && st !== "todo" ? "todo" : st;
  if (row.status !== "moved") row.moved_to = null;
  if (row.status !== "doing" && openSess(row)) { stopSess(row); setTimeout(timerChanged); }
  queue("planner_blocks", row); paintBlocks(); paintSoft();
}
async function moveToTomorrow(row){
  const t = addD(row.day, 1);
  try { await loadMonth(t.slice(0, 7)); } catch (e) {}
  if (openSess(row)) { stopSess(row); setTimeout(timerChanged); }
  if (row.routine_id) {   // 반복 블럭: 내일도 같은 반복이 들어가면 복사하지 않아요
    seedDay(t);
    if (dayBlocks(t).some(b => b && b.routine_id === row.routine_id)) {
      row.status = "moved"; row.moved_to = t; queue("planner_blocks", row); paintBlocks(); paintSoft();
      toast("내일도 반복 블럭으로 들어가 있어요"); return;
    }
  }
  const a = dayBlocks(t), free = a.findIndex(b => !b || !b.keyword.trim());
  if (free >= 0) {
    const n = ensureBlock(t, free);
    Object.assign(n, { keyword: row.keyword, detail: row.detail, tag: row.tag, goal_id: row.goal_id, status: "todo" });
    queue("planner_blocks", n);
    toast(`내일 ${SLOTS[free]} 블럭으로 옮겼어요`);
  } else {
    const d = ensureDay(t); d.inbox = [...(d.inbox || []), { id: uuid().slice(0, 8), text: row.keyword, from: row.day }]; queue("planner_days", d);
    toast("내일 블럭이 꽉 차서 '미룬 일'에 넣었어요");
  }
  row.status = "moved"; row.moved_to = t; queue("planner_blocks", row); paintBlocks(); paintSoft();
}
function reorder(from, to){
  if (from === to) return;
  const a = dayBlocks(S.day).slice();
  const [m] = a.splice(from, 1); a.splice(to, 0, m);
  S.blocks[S.day] = a;
  a.forEach((b, i) => { if (b && b.slot !== i) { b.slot = i; queue("planner_blocks", b); } });
  paintBlocks();
}
function quickAdd(text){
  text = text.trim(); if (!text) return;
  const a = dayBlocks(S.day), free = a.findIndex(b => !b || !b.keyword.trim());
  if (free >= 0) { const r = ensureBlock(S.day, free); r.keyword = text; queue("planner_blocks", r); toast(`${SLOTS[free]} 블럭에 넣었어요`); }
  else { const d = ensureDay(S.day); d.inbox = [...(d.inbox || []), { id: uuid().slice(0, 8), text, from: "" }]; queue("planner_days", d); toast("6블럭이 꽉 차서 '미룬 일'에 넣었어요"); }
  paintBlocks(); patchDay();
}
function placeInbox(id){
  const d = ensureDay(S.day), it = (d.inbox || []).find(x => x.id === id); if (!it) return;
  const a = dayBlocks(S.day), free = a.findIndex(b => !b || !b.keyword.trim());
  if (free < 0) { toast("빈 블럭이 없어요. 블럭 하나를 비우거나 내일로 미뤄 주세요"); return; }
  const r = ensureBlock(S.day, free); r.keyword = it.text; queue("planner_blocks", r);
  d.inbox = d.inbox.filter(x => x.id !== id); queue("planner_days", d);
  paintBlocks(); patchDay();
}

// ---------- 통계 ----------
function dayStat(d){
  const all = (S.blocks[d] || []).filter(b => b && b.keyword.trim()), a = all.filter(b => b.status !== "moved");   // 미룬 블럭은 다음 날에서 셈
  const done = a.filter(b => b.status === "done").length;
  const core = a.filter(b => b.tag === "core"), coreDone = core.filter(b => b.status === "done").length;
  return { planned: a.length, done, core: core.length, coreDone, moved: all.length - a.length, rest: a.filter(b => b.tag === "rest").length };
}
function weekStat(mon){
  const days = Array.from({ length: 7 }, (_, i) => addD(mon, i)).map(d => ({ d, ...dayStat(d) }));
  const sum = k => days.reduce((s, x) => s + x[k], 0);
  return { days, planned: sum("planned"), done: sum("done"), core: sum("core"), coreDone: sum("coreDone"), moved: sum("moved"), rest: sum("rest") };
}
const weekGoals = mon => S.goals.filter(g => g.level === "week" && g.period === mon).sort((a, b) => a.sort - b.sort);
function goalUse(g, mon){
  let used = 0, done = 0;
  for (let i = 0; i < 7; i++) (S.blocks[addD(mon, i)] || []).forEach(b => { if (b && b.goal_id === g.id && b.keyword.trim()) { used++; if (b.status === "done") done++; } });
  return { used, done };
}
const pctTxt = (a, b) => b ? Math.round(a / b * 100) + "%" : "—";
function goalColor(g){
  let x = g, n = 0;
  while (x && x.level !== "year" && x.parent_id && n++ < 3) x = S.goals.find(y => y.id === x.parent_id);
  if (x && x.level === "year") { const ys = S.goals.filter(y => y.level === "year" && y.period === x.period).sort((a, b) => a.sort - b.sort || String(a.created_at).localeCompare(String(b.created_at))); return x.color || GOAL_COLORS[Math.max(0, ys.indexOf(x)) % GOAL_COLORS.length]; }
  return "var(--mute)";
}

// ---------- 화면: 공통 ----------
function topHtml(){
  const L = layout();
  return `<header class="top">
    <a class="brand" href="#/"><span class="mark">${MARK}</span><b>${APP_NAME}</b></a>
    <nav class="tabs">${[["day", "오늘", "#/"], ["week", "주간", "#/week"], ["month", "월간", "#/month"], ["books", "교재", "#/books"], ["goals", "목표", "#/goals"]].map(([k, t, h]) => `<a href="${h}" class="${S.view === k ? "on" : ""}">${t}</a>`).join("")}</nav>
    <span class="grow"></span>
    ${(S.view === "day" || S.view === "month" || (S.view === "books" && S.bookId)) && L !== "phone" ? inkbarHtml() : ""}
    <span id="sync" class="sync" data-s="${S.sync}"></span>
    <button class="ib" data-act="theme" title="종이 / 다크">${document.documentElement.dataset.theme === "dark" ? "☾" : "☀︎"}</button>
    <button class="ib" data-act="settings" title="설정">⚙︎</button>
  </header>`;
}
function inkbarHtml(){
  const k = Ink.tool.kind, P = Ink.pens, ck = k === "hl" ? "hl" : "pen", cur = P[ck].c;
  return `<div class="inkbar" role="toolbar" aria-label="필기 도구">
    <button class="ib pen-mode${Ink.mode ? " on" : ""}" data-act="inkmode" title="마우스·손가락으로 필기 (애플펜슬은 항상 필기돼요)">✍︎</button>
    <span class="sep"></span>
    <button class="ib tool${k === "pen" ? " on" : ""}" data-ink="pen" title="펜 · 한 번 더 누르면 종류·색·굵기"><span>${BRUSHES[P.pen.b].icon}</span><i class="tdot" style="background:${colorCss(P.pen.c)}"></i></button>
    <button class="ib tool${k === "hl" ? " on" : ""}" data-ink="hl" title="형광펜 · 한 번 더 누르면 색·굵기"><span class="hlic" style="background:${colorCss(P.hl.c)}"></span></button>
    <button class="ib${k === "eraser" ? " on" : ""}" data-ink="eraser" title="지우개">⌫</button>
    <button class="ib lasso-b${k === "lasso" ? " on" : ""}" data-ink="lasso" title="올가미 선택 · 감싸서 옮기기·크기·색·복사·삭제"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="3 2.6"><path d="M12 4c5 0 8.5 2.3 8.5 5.5S17 15 12 15 3.5 12.7 3.5 9.5 7 4 12 4z"/><path d="M7.5 14.2c-1.6 1-2 2.8-.6 3.9 1.2.9 3 .4 3.6-1" stroke-dasharray="0"/></svg></button>
    <span class="sep"></span>
    ${P[ck].recent.slice(0, 3).map(c => `<button class="dot${ck === "hl" ? " hl" : ""}${c === cur && k !== "eraser" ? " on" : ""}" data-pc="${esc(c)}" style="background:${colorCss(c)}" title="최근 색"></button>`).join("")}
    <button class="ib more${S.pp ? " on" : ""}" data-act="penpanel" title="펜 종류 · 색 · 굵기">⋯</button>
    <span class="sep"></span>
    <button class="ib" data-act="undo" title="실행 취소" ${Ink.canUndo() ? "" : "disabled"}>↶</button>
    <button class="ib" data-act="redo" title="다시 실행" ${Ink.canRedo() ? "" : "disabled"}>↷</button>
    <button class="ib${Ink.hidden ? " on" : ""}" data-act="inkhide" title="필기 숨기기/보이기">${Ink.hidden ? "◌" : "◉"}</button>
  </div>`;
}

// ---------- 펜 설정 패널: 종류 · 색 · 굵기 ----------
const SWATCH = { pen: ["k", "b", "r", "#2e9e5b", "#f08a24", "#7b4fd6", "#8b5a2b", "#8a8f98"], hl: ["y", "m", "p", "#ffa94d", "#74c0fc", "#b197fc"] };
const SAT = { pen: 72, hl: 95 };
function hexHsl(hex){
  let [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}
function hslHex(h, s, l){
  s /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, "0");
  return `#${f(0)}${f(8)}${f(4)}`;
}
const toHex = c => /^#[0-9a-f]{6}$/i.test(c) ? c : TOKEN_HEX[c] || "#1d1d1f";
function ppPreview(kind){
  const P = Ink.pens[kind], ar = 5, n = 40;
  const p = Array.from({ length: n }, (_, i) => { const x = 0.07 + 0.86 * i / (n - 1); return [x, 0.5 + 0.26 * Math.sin(x * Math.PI * 2.3), 0.3 + 0.6 * Math.sin(Math.PI * i / (n - 1))]; });
  const st = { id: "pv", t: kind, c: P.c, w: (kind === "hl" ? 0.022 : 0.0042) * (P.z || 1) * 2.2, pr: 1, sm: Ink.smooth, p, ...(kind === "pen" ? { b: P.b } : {}) };
  return `<svg class="ink-layer pp-svg" viewBox="0 0 1000 200" preserveAspectRatio="none">${strokeSvg(st, ar)}</svg>`;
}
function penPanelHtml(kind){
  const P = Ink.pens[kind], [h, , l] = hexHsl(toHex(P.c));
  return `<div class="pp-h"><span class="seg"><button class="${kind === "pen" ? "on" : ""}" data-ppk="pen">펜</button><button class="${kind === "hl" ? "on" : ""}" data-ppk="hl">형광펜</button></span><button class="ib" data-act="pp-x" aria-label="닫기">×</button></div>
    ${kind === "pen" ? `<div class="pp-types">${Object.entries(BRUSHES).map(([k, b]) => `<button class="${P.b === k ? "on" : ""}" data-pb="${k}"><span>${b.icon}</span>${b.name}</button>`).join("")}</div>` : ""}
    <div class="pp-prev" id="pp-prev">${ppPreview(kind)}</div>
    <div class="pp-sw">${SWATCH[kind].map(c => `<button class="dot${kind === "hl" ? " hl" : ""}${c === P.c ? " on" : ""}" data-pc="${c}" style="background:${colorCss(c)}"></button>`).join("")}</div>
    <label class="pp-sl"><span>색상</span><input type="range" min="0" max="359" value="${h}" data-pp="h" class="hue"></label>
    <label class="pp-sl"><span>밝기</span><input type="range" min="${kind === "hl" ? 45 : 8}" max="${kind === "hl" ? 85 : 70}" value="${l}" data-pp="l" id="pp-l" class="lum" style="--h:${h};--s:${SAT[kind]}%"></label>
    <label class="pp-sl"><span>굵기</span><input type="range" min="0.4" max="${kind === "hl" ? 2.5 : 4}" step="0.1" value="${P.z || 1}" data-pp="z"><b class="num" id="pp-z">${(P.z || 1).toFixed(1)}×</b></label>`;
}
function openPP(kind){
  const el = $("#penpanel"); if (!el) return;
  S.pp = kind; el.innerHTML = penPanelHtml(kind); el.classList.add("on");
  const a = $(".inkbar .more") || $(".inkbar"), r = a ? a.getBoundingClientRect() : { left: 20, bottom: 70, top: 70, right: 20 };
  const w = Math.min(340, innerWidth - 16); el.style.width = w + "px";
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w + 20)) + "px";
  if (r.top > innerHeight / 2) { el.style.top = ""; el.style.bottom = (innerHeight - r.top + 10) + "px"; } else { el.style.bottom = ""; el.style.top = (r.bottom + 10) + "px"; }
  $$(".inkbar .more").forEach(b => b.classList.add("on"));
}
function closePP(){ S.pp = null; const el = $("#penpanel"); if (el) { el.classList.remove("on"); el.innerHTML = ""; } $$(".inkbar .more").forEach(b => b.classList.remove("on")); }
function refreshPP(full){
  if (!S.pp) return;
  if (full) return openPP(S.pp);
  const P = Ink.pens[S.pp];
  $("#pp-prev").innerHTML = ppPreview(S.pp);
  $$("#penpanel .pp-sw [data-pc]").forEach(b => b.classList.toggle("on", b.dataset.pc === P.c));
  $("#pp-z").textContent = (P.z || 1).toFixed(1) + "×";
}
document.addEventListener("pointerdown", e => { if (S.pp && !e.target.closest("#penpanel, .inkbar")) closePP(); }, true);
function bottomHtml(){
  return `<nav class="bottom">${[["day", "오늘", "#/", "▦"], ["week", "주간", "#/week", "▤"], ["month", "월간", "#/month", "▣"], ["books", "교재", "#/books", "📖"], ["goals", "목표", "#/goals", "◎"]].map(([k, t, h, i]) => `<a href="${h}" class="${S.view === k ? "on" : ""}"><span>${i}</span>${t}</a>`).join("")}<button data-act="inkpanel" class="${Ink.mode ? "on" : ""}"><span>✍︎</span>필기</button></nav>
  ${S.inkPanel ? `<div class="inkfloat glass">${inkbarHtml()}</div>` : ""}`;
}

// ---------- 화면: 오늘 ----------
function dayHeadHtml(){
  const d = pd(S.day), st = dayStat(S.day), t = S.day === today();
  const ring = st.planned ? st.done / st.planned : 0;
  return `<div class="dayhead">
    <div class="dh-date">
      <button class="ib" data-go="${addD(S.day, -1)}" aria-label="전날">‹</button>
      <div><small>${d.getFullYear()}.${pad(d.getMonth() + 1)} · ${["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"][d.getDay()]}</small><h1>${d.getMonth() + 1}월 ${d.getDate()}일${t ? ` <em>오늘</em>` : ""}</h1></div>
      <button class="ib" data-go="${addD(S.day, 1)}" aria-label="다음날">›</button>
      ${t ? "" : `<button class="chip" data-go="${today()}">오늘로</button>`}
    </div>
    ${streakChip()}
    <div class="ring" style="--p:${ring}" title="완료 ${st.done}/${st.planned}"><b>${st.done}<small>/${st.planned || 6}</small></b></div>
    <button class="btn ai" data-act="coach">✦ AI 코치</button>
  </div>
  <div id="ritual">${ritualHtml()}</div>
  <div id="strip">${stripHtml()}</div>
  <div id="tdp">${panelsHtml()}</div>
  <div class="sheet focus" data-ink="day" style="--ar:${FOCUS_AR}"><span class="lbl">오늘의 한 줄</span><input data-day="focus" placeholder="오늘 가장 중요한 한 가지는?" value="${esc((S.days[S.day] || {}).focus)}" maxlength="80"></div>
  <div class="quick"><input id="qa" placeholder="＋ 빠른 추가 — 키워드 적고 Enter → 첫 빈 블럭으로" maxlength="40" enterkeyhint="done"><div id="inbox"></div></div>`;
}
function inboxHtml(){
  const ib = (S.days[S.day] || {}).inbox || [];
  return ib.length ? `<span class="lbl">미룬 일</span>${ib.map(x => `<span class="ibx"><button data-place="${esc(x.id)}" title="빈 블럭에 넣기">${esc(x.text)}</button><button class="x" data-unbox="${esc(x.id)}" aria-label="삭제">×</button></span>`).join("")}` : "";
}
function goalOpts(row){
  const wk = weekGoals(monday(S.day));
  return `<option value="">목표 없음</option>${wk.map(g => `<option value="${g.id}"${row && row.goal_id === g.id ? " selected" : ""}>◆ ${esc(g.title)}</option>`).join("")}`;
}
function blockHtml(i){
  const b = (S.blocks[S.day] || [])[i], tag = b ? b.tag : "normal", st = b ? b.status : "todo", empty = !b || !b.keyword.trim();
  const g = b && b.goal_id && S.goals.find(x => x.id === b.goal_id), sj = subjOf(b);
  return `<article class="blk t-${tag} s-${st}${empty ? " empty" : ""}${S.open.has(i) ? " open" : ""}${sj ? " has-sj" : ""}" data-slot="${i}"${sj ? ` style="--sc:${esc(sj.color)}"` : ""}>
    <div class="bh">
      <span class="grip" draggable="true" title="끌어서 순서 바꾸기" aria-label="순서 바꾸기">⠿</span>
      <button class="per" data-act="toggle" data-i="${i}">${SLOTS[i]}</button>${b && b.routine_id ? `<span class="rbadge" title="반복 블럭">↻</span>` : ""}
      <input class="tm" data-f="time_hint" data-i="${i}" placeholder="시간" value="${esc(b && b.time_hint)}" maxlength="20">
      <span class="tags">${Object.entries(TAGS).map(([k, t]) => `<button class="tg tg-${k}${tag === k ? " on" : ""}" data-tag="${k}" data-i="${i}">${t}</button>`).join("")}</span>
      ${timerBtn(b, i)}<button class="chk${st === "done" ? " on" : ""}" data-st="done" data-i="${i}" aria-label="완료">✓</button>
    </div>
    <div class="sheet" data-ink="blk" data-i="${i}" style="--ar:${BLOCK_AR}">
      ${g || sj ? `<span class="bl-tags">${sj ? `<span class="gl sj" style="--g:${esc(sj.color)}">● ${esc(sj.name)}</span>` : ""}${g ? `<span class="gl" style="--g:${goalColor(g)}">◆ ${esc(g.title)}</span>` : ""}</span>` : ""}
      <input class="kw" data-f="keyword" data-i="${i}" placeholder="${["행동 키워드 — 예: 기획서 초안", "행동 키워드", "행동 키워드", "행동 키워드", "행동 키워드", "행동 키워드"][i]}" value="${esc(b && b.keyword)}" maxlength="40">
      <textarea class="dt" data-f="detail" data-i="${i}" placeholder="메모 · 세부 할 일" rows="3">${esc(b && b.detail)}</textarea>
      ${st === "moved" && b.moved_to ? `<span class="moved">→ ${pd(b.moved_to).getMonth() + 1}/${pd(b.moved_to).getDate()}로 미룸</span>` : ""}
    </div>
    <div class="bf">
      ${b && (sess(b).length || planMin(b)) ? `<div class="pva">${pvaHtml(b)}</div>` : ""}
      <span class="sts">${Object.entries(STS).map(([k, t]) => `<button class="sb sb-${k}${st === k ? " on" : ""}" data-st="${k}" data-i="${i}">${t}</button>`).join("")}</span>
      <span class="bf-r">${S.subjects.length ? `<select data-f="subject_id" data-i="${i}" aria-label="과목">${subjOpts(b)}</select>` : ""}<select data-f="goal_id" data-i="${i}" aria-label="주간 목표">${goalOpts(b)}</select>${empty ? "" : recallBtn(b, i) + `<button class="rcb qz" data-act="quiz-blk" data-i="${i}" title="이 블럭 노트·필기로 AI 퀴즈">✦ 퀴즈</button>`}${empty && !(b && strokesOf(b.ink).length) ? "" : `<button class="clr" data-act="clear" data-i="${i}" title="블럭 비우기">비우기</button>`}</span>
      ${sj && sj.total_units ? `<label class="units"><span>진도</span><input type="number" inputmode="numeric" min="0" data-f="units" data-i="${i}" value="${b.units || ""}" placeholder="0"><span>${esc(sj.unit_label || "쪽")}</span><small class="note">${esc(sj.name)} ${sj.done_units}/${sj.total_units}${esc(sj.unit_label || "쪽")}</small></label>` : ""}
      <label class="pdca"><b>C</b><input data-f="check_note" data-i="${i}" placeholder="한 줄 회고 — 어땠나요?" value="${esc(b && b.check_note)}" maxlength="80"></label>
      <label class="pdca"><b>A</b><input data-f="act_note" data-i="${i}" placeholder="다음엔 이렇게" value="${esc(b && b.act_note)}" maxlength="80"></label>
    </div>
  </article>`;
}
function timerBtn(b, i){
  const run = b && openSess(b);
  if (run) return `<button class="tmr on" data-tmr="pause" data-i="${i}" data-id="${b.id}" title="일시정지"><span class="pulse"></span><span class="num" data-tick="${b.id}">${tickText(b)}</span></button>`;
  const a = b ? actualSec(b) : 0;
  return `<button class="tmr" data-tmr="start" data-i="${i}" title="타이머 시작">▶${a >= 60 ? `<span class="num">${fmtDur(a)}</span>` : ""}</button>`;
}
function pvaHtml(b){
  const a = actualSec(b), p = planMin(b) * 60, r = p ? a / p : 0;
  return `<span>⏱ 실제 <b class="num">${fmtDur(a)}</b>${p ? ` / 계획 ${fmtDur(p)}` : ""}${pomoRounds(b) ? ` · 🍅×${pomoRounds(b)}` : ""}${focTxt(focOf([b]).avg)}</span>${p ? `<span class="meter${r > 1.15 ? " over" : ""}"><i style="width:${Math.min(100, r * 100)}%"></i></span>` : ""}${openSess(b) ? "" : sess(b).length ? `<button class="chip" data-act="focus" data-id="${b.id}">집중 화면</button>` : ""}`;
}
function blocksHtml(){
  return PERIODS.map(([p, ic], k) => `<section class="period"><h3><span>${ic}</span>${p}</h3><div class="pair">${blockHtml(k * 2)}${blockHtml(k * 2 + 1)}</div></section>`).join("");
}
function reviewHtml(){
  const d = S.days[S.day] || {};
  return `<section class="card review"><h3>하루 회고</h3>
    <div class="moods">${["😣", "😕", "🙂", "😊", "🤩"].map((m, i) => `<button data-mood="${i + 1}" class="${d.mood === i + 1 ? "on" : ""}">${m}</button>`).join("")}</div>
    <textarea data-day="review" rows="3" placeholder="잘한 것 · 아쉬운 것 · 내일 바꿀 한 가지">${esc(d.review)}</textarea></section>`;
}
function noteHtml(){
  const d = S.days[S.day] || {}, L = layout();
  const collapsible = L !== "pad";
  return `<section class="card notecard${collapsible && !S.noteOpen ? " shut" : ""}"><h3>자유 노트 · 아이디어 ${collapsible ? `<button class="chip" data-act="note">${S.noteOpen ? "접기" : "펼치기"}</button>` : ""}</h3>
    ${!collapsible || S.noteOpen ? `<div class="sheet paper-lines" data-ink="note" style="--ar:${NOTE_AR}"><textarea data-day="note_text" placeholder="자유롭게 쓰거나, 애플펜슬로 그려 보세요">${esc(d.note_text)}</textarea></div><div class="note-pages" id="note-pages"></div>` : ""}</section>`;
}
function notePages({ pages, removable }){
  const el = $("#note-pages"); if (!el) return;
  el.innerHTML = `<span class="note">${pages}페이지${pages > 1 ? " · 아래로 이어져요" : ""}</span><span>${removable ? `<button class="chip" data-act="rmpage">빈 페이지 빼기</button> ` : ""}<button class="chip" data-act="addpage">+ 페이지 추가</button></span>`;
}
function calHtml(){
  const d = pd(S.day), y = d.getFullYear(), m = d.getMonth(), first = new Date(y, m, 1), start = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
  const cells = []; for (let i = 0; i < start; i++) cells.push(`<span></span>`);
  for (let k = 1; k <= n; k++) {
    const key = ds(new Date(y, m, k)), st = dayStat(key), p = st.planned ? st.done / st.planned : 0;
    cells.push(`<button data-go="${key}" class="${key === S.day ? "sel" : ""}${key === today() ? " td" : ""}" style="--p:${p}"><span>${k}</span>${st.planned ? `<i></i>` : ""}</button>`);
  }
  const ym = `${y}-${pad(m + 1)}`, mk = S.goals.filter(g => g.level === "month" && g.period === ym);
  return `<section class="card cal"><div class="cal-h"><button class="ib" data-go="${ds(new Date(y, m - 1, 1))}">‹</button><b>${y}년 ${m + 1}월</b><button class="ib" data-go="${ds(new Date(y, m + 1, 1))}">›</button></div>
    <div class="cal-g">${"월화수목금토일".split("").map(w => `<small>${w}</small>`).join("")}${cells.join("")}</div></section>
    <section class="card"><h3>${m + 1}월 핵심 키워드</h3>${mk.length ? mk.map(g => `<p class="kwl" style="--g:${goalColor(g)}">◆ ${esc(g.title)}</p>`).join("") : `<p class="note">아직 없어요. <a href="#/goals">목표 탭</a>에서 연간 목표와 이어서 정해 보세요.</p>`}</section>`;
}
function reportHtml(mon){
  const w = weekStat(mon), wk = weekGoals(mon), max = Math.max(1, ...w.days.map(x => x.planned));
  return `<section class="card report"><h3>이번 주 달성률 <small>${pd(mon).getMonth() + 1}/${pd(mon).getDate()} 주</small>${S.view !== "week" ? `<a class="chip rv-link" href="#/week?d=${mon}">✦ AI 주간 회고</a>` : ""}</h3>
    <div class="kpis"><div><b>${pctTxt(w.done, w.planned)}</b><small>블럭 완료 ${w.done}/${w.planned}</small></div><div><b>${pctTxt(w.coreDone, w.core)}</b><small>★ 코어 사수 ${w.coreDone}/${w.core}</small></div><div><b>${w.moved}</b><small>내일로 미룸</small></div></div>
    ${focusRep(mon)}
    ${netWeekHtml(mon)}
    ${subjWeekHtml(mon)}
    ${recallWeekHtml(mon)}
    ${wrongWeekHtml(mon)}
    <div class="bars">${w.days.map(x => `<button data-go="${x.d}" class="${x.d === S.day ? "sel" : ""}"><span class="bar"><i style="height:${x.planned / max * 100}%"></i><em style="height:${x.done / max * 100}%"></em></span><small>${WD[pd(x.d).getDay()]}</small></button>`).join("")}</div>
    ${wk.length ? `<h4>주간 블럭 배분</h4>${wk.map(g => { const u = goalUse(g, mon), t = g.target || 0; return `<div class="alloc" style="--g:${goalColor(g)}"><span>◆ ${esc(g.title)}</span><span class="num">${u.done}/${t || u.used}</span><span class="meter"><i style="width:${t ? Math.min(100, u.used / t * 100) : 0}%"></i><em style="width:${t ? Math.min(100, u.done / t * 100) : 0}%"></em></span></div>`; }).join("")}` : `<p class="note">주간 목표를 정하면 블럭 배분이 여기 보여요.</p>`}
  </section>`;
}
function focusRep(mon){
  const per = focusWeek(mon), act = per.reduce((s, x) => s + x.act, 0), plan = per.reduce((s, x) => s + x.plan, 0);
  if (!act && !plan) return "";
  const mx = Math.max(1, ...per.map(x => Math.max(x.plan, x.act)));
  return `<div class="fr"><div class="fr-h"><b class="num">${fmtDur(act)}</b><small>이번 주 집중${plan ? ` · 계획 ${fmtDur(plan)}` : ""}</small></div>
    ${per.map((x, k) => `<div class="fr-r"><span>${PERIODS[k][0]}</span><span class="fr-b"><i style="width:${x.plan / mx * 100}%"></i><em style="width:${x.act / mx * 100}%"></em></span><small class="num">${x.act || x.plan ? `${fmtDur(x.act)}${x.plan ? `/${fmtDur(x.plan)}` : ""}` : "—"}</small></div>`).join("")}</div>`;
}
function dayHtml(){
  const L = layout(), mon = monday(S.day);
  const main = `<div class="col-day">${dayHeadHtml()}<div id="blocks" class="blocks">${blocksHtml()}</div>${reviewHtml()}${L !== "pad" ? noteHtml() : ""}</div>`;
  if (L === "mac") return `<div class="grid3"><aside class="col-side">${calHtml()}</aside>${main}<aside class="col-side">${reportHtml(mon)}</aside></div>`;
  if (L === "pad") return `<div class="grid2">${main}<aside class="col-note">${noteHtml()}${reportHtml(mon)}</aside></div>`;
  return `<div class="grid1">${main}${L === "mid" ? reportHtml(mon) : ""}</div>`;
}

// ---------- 화면: 월간 펼침 ----------
// 달력 전체가 필기면이에요 (애플펜슬로 바로 메모). 칸마다 공부(집중) 시간을 색 농도로 보여줘요.
const fmtH = m => { m = Math.round(m); if (!m) return ""; const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h}h${pad(r)}` : `${h}h`) : `${r}m`; };
const dayFocusMin = d => (S.blocks[d] || []).reduce((t, b) => t + (b ? actualSec(b) : 0), 0) / 60;
function monthGrid(first){ const d = pd(first), start = addD(first, -((d.getDay() + 6) % 7)); return Array.from({ length: 42 }, (_, i) => addD(start, i)); }
function monthStats(first){
  const ym = first.slice(0, 7), n = new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate();
  const days = Array.from({ length: n }, (_, i) => addD(first, i));
  let focus = 0, plan = 0, studied = 0, done = 0, planned = 0, core = 0, coreDone = 0, reviewed = 0; const per = [0, 0, 0], kw = new Map();
  for (const d of days) {
    const st = dayStat(d), fm = dayFocusMin(d);
    done += st.done; planned += st.planned; core += st.core; coreDone += st.coreDone;
    if (fm >= 1) studied++; focus += fm;
    if ((S.days[d] || {}).reviewed_at) reviewed++;
    (S.blocks[d] || []).forEach(b => {
      if (!b || !b.keyword.trim()) return;
      const a = actualSec(b) / 60; plan += planMin(b); per[Math.floor(b.slot / 2)] += a;
      const k = b.keyword.trim(), o = kw.get(k) || { k, min: 0, n: 0, done: 0 }; o.min += a; o.n++; if (b.status === "done") o.done++; kw.set(k, o);
    });
  }
  const weeks = []; for (let m = monday(first); m <= days[days.length - 1]; m = addD(m, 7)) { let t = 0; for (let i = 0; i < 7; i++) { const d = addD(m, i); if (d.slice(0, 7) === ym) t += dayFocusMin(d); } weeks.push({ m, t }); }
  const top = [...kw.values()].sort((a, b) => b.min - a.min || b.n - a.n).slice(0, 6);
  return { n, focus, plan, studied, done, planned, core, coreDone, reviewed, per, weeks, top };
}
function mcalHtml(first){
  const ym = first.slice(0, 7), td = today();
  const mx = Math.max(120, ...monthGrid(first).map(dayFocusMin));
  return monthGrid(first).map(d => {
    const out = d.slice(0, 7) !== ym, bl = (S.blocks[d] || []).filter(b => b && b.keyword.trim()), fm = dayFocusMin(d);
    const c = bl.find(b => b.tag === "core"), heat = fm ? Math.min(1, 0.18 + fm / mx * 0.82) : 0;
    const dots = bl.slice(0, 6).map(b => `<i class="s-${b.status}${b.tag === "core" ? " core" : ""}"></i>`).join("");
    return `<button class="mc${out ? " out" : ""}${d === td ? " td" : ""}${pd(d).getDay() === 0 ? " sun" : ""}" data-go="${d}" style="--h:${heat.toFixed(2)}">
      <span class="mc-d">${pd(d).getDate()}</span>${fm >= 1 ? `<span class="mc-t">${fmtH(fm)}</span>` : ""}
      ${c ? `<span class="mc-k">★ ${esc(c.keyword)}</span>` : bl[0] ? `<span class="mc-k n">${esc(bl[0].keyword)}</span>` : ""}
      ${dots ? `<span class="mc-dots">${dots}</span>` : ""}</button>`;
  }).join("");
}
function monthSideHtml(first){
  const M = monthStats(first), ym = first.slice(0, 7), mk = S.goals.filter(g => g.level === "month" && g.period === ym);
  const pmax = Math.max(1, ...M.per), wmax = Math.max(1, ...M.weeks.map(w => w.t)), tmax = Math.max(1, ...M.top.map(t => t.min));
  return `<section class="card msum"><h3>${+ym.slice(5)}월 공부 요약</h3>
    <div class="kpis"><div><b>${fmtH(M.focus) || "0m"}</b><small>총 순공 시간</small></div><div><b>${M.studied}일</b><small>공부한 날 / ${M.n}일</small></div><div><b>${M.studied ? fmtH(M.focus / M.studied) : "—"}</b><small>공부한 날 평균</small></div></div>
    <div class="kpis"><div><b>${pctTxt(M.done, M.planned)}</b><small>블럭 완료 ${M.done}/${M.planned}</small></div><div><b>${pctTxt(M.coreDone, M.core)}</b><small>★ 코어 사수</small></div><div><b>${M.reviewed}일</b><small>저녁 회고</small></div></div>
    ${M.plan ? `<p class="note">계획 ${fmtH(M.plan)} 중 실제 ${fmtH(M.focus)} (${pctTxt(M.focus, M.plan)})</p>` : ""}
  </section>
  ${subjMonthHtml(first)}
  <section class="card"><h3>무엇을 가장 오래 공부했나</h3>
    ${M.top.length ? M.top.map(t => `<div class="mk-r"><span class="mk-n">${esc(t.k)}</span><span class="mk-b"><i style="width:${t.min / tmax * 100}%"></i></span><small class="num">${fmtH(t.min) || "0m"} · ${t.done}/${t.n}</small></div>`).join("") : `<p class="note">블럭 타이머로 공부 시간을 재면 여기에 모여요.</p>`}
  </section>
  <section class="card"><h3>언제 공부가 잘 되나</h3>
    ${PERIODS.map(([p, ic], k) => `<div class="mk-r"><span class="mk-n">${ic} ${p}</span><span class="mk-b"><i style="width:${M.per[k] / pmax * 100}%"></i></span><small class="num">${fmtH(M.per[k]) || "—"}${focTxt(focRange(first, addD(first, M.n - 1)).per[k])}</small></div>`).join("")}
    ${focLenHtml(focByLen(first, addD(first, M.n - 1)), true)}
    <h4>주별 집중 시간</h4>
    <div class="mw">${M.weeks.map(w => `<a href="#/week?d=${w.m}" class="mw-c"><span class="bar"><em style="height:${w.t / wmax * 100}%"></em></span><small>${pd(w.m).getMonth() + 1}/${pd(w.m).getDate()}</small><b class="num">${fmtH(w.t) || "·"}</b></a>`).join("")}</div>
  </section>
  <section class="card"><h3>${+ym.slice(5)}월 핵심 키워드</h3>${mk.length ? mk.map(g => `<p class="kwl" style="--g:${goalColor(g)}">◆ ${esc(g.title)}</p>`).join("") : `<p class="note">아직 없어요. <a href="#/goals">목표 탭</a>에서 정해 보세요.</p>`}</section>`;
}
function monthHtml(){
  const first = S.day.slice(0, 8) + "01", y = +first.slice(0, 4), m = +first.slice(5, 7);
  const prev = ds(new Date(y, m - 2, 1)), next = ds(new Date(y, m, 1));
  return `<div class="mo">
    <div class="wk-h"><button class="ib" data-gomonth="${prev}">‹</button><h2>${y}년 ${m}월</h2><button class="ib" data-gomonth="${next}">›</button>${first.slice(0, 7) !== today().slice(0, 7) ? `<button class="chip" data-gomonth="${today().slice(0, 8)}01">이번 달</button>` : ""}</div>
    <div class="mo-cols">
      <div class="card mo-cal">
        <div class="mo-wd">${"월화수목금토일".split("").map(w => `<small>${w}</small>`).join("")}</div>
        <div class="sheet mo-sheet" data-ink="month" data-first="${first}" style="--ar:${MONTH_AR}"><div class="mcal" id="mcal">${mcalHtml(first)}</div></div>
        <p class="note mo-tip">펜슬로 달력 위에 바로 메모해요 · 손가락으로 날짜를 누르면 그날로 가요 · 칸 색이 진할수록 오래 공부한 날</p>
      </div>
      <aside id="mside">${monthSideHtml(first)}</aside>
    </div></div>`;
}
function refreshMonth(){
  const sh = $('.sheet[data-ink="month"]'); if (!sh) return paint();
  const first = sh.dataset.first;
  const cal = $("#mcal"); if (cal) cal.innerHTML = mcalHtml(first);
  const side = $("#mside"); if (side) side.innerHTML = monthSideHtml(first);
  if (sh._ink && !sh._ink.busy()) sh._ink.setDoc((S.days[first] || {}).month_ink);
}

// ---------- 화면: 주간 ----------
function weekHtml(){
  const mon = monday(S.day), w = weekStat(mon), wk = weekGoals(mon), L = layout();
  const days = Array.from({ length: 7 }, (_, i) => addD(mon, i));
  const cell = (d, i) => { const b = (S.blocks[d] || [])[i]; if (!b || !b.keyword.trim()) return `<button class="wc empty" data-go="${d}"></button>`;
    const g = b.goal_id && S.goals.find(x => x.id === b.goal_id);
    return `<button class="wc t-${b.tag} s-${b.status}" data-go="${d}" ${g ? `style="--g:${goalColor(g)}"` : ""}><span>${b.tag === "core" ? "★ " : ""}${esc(b.keyword)}</span>${b.status === "done" ? "<i>✓</i>" : b.status === "moved" ? "<i>→</i>" : ""}</button>`; };
  const grid = L === "phone"
    ? `<div class="wlist">${days.map(d => `<section class="card"><h3><a href="#/?d=${d}">${pd(d).getMonth() + 1}/${pd(d).getDate()} ${WD[pd(d).getDay()]}</a> <small>${dayStat(d).done}/${dayStat(d).planned}</small></h3><div class="wrow">${SLOTS.map((_, i) => cell(d, i)).join("")}</div></section>`).join("")}</div>`
    : `<div class="wgrid card"><span></span>${days.map(d => `<a class="wh${d === today() ? " td" : ""}" href="#/?d=${d}"><small>${WD[pd(d).getDay()]}</small>${pd(d).getDate()}</a>`).join("")}
      ${SLOTS.map((s, i) => `<span class="wl">${s}</span>${days.map(d => cell(d, i)).join("")}`).join("")}</div>`;
  return `<div class="wk">
    <div class="wk-h"><button class="ib" data-goweek="${addD(mon, -7)}">‹</button><h2>${pd(mon).getMonth() + 1}월 ${pd(mon).getDate()}일 주</h2><button class="ib" data-goweek="${addD(mon, 7)}">›</button></div>
    <div class="wk-cols">
      <div>${grid}</div>
      <aside>${reviewCardHtml(mon)}${reportHtml(mon)}${weekGoalEditor(mon)}</aside>
    </div></div>`;
}
function weekGoalEditor(mon){
  const ym = mon.slice(0, 7), mk = S.goals.filter(g => g.level === "month" && (g.period === ym || g.period === addD(mon, 6).slice(0, 7)));
  return `<section class="card"><h3>이번 주 목표 · 블럭 배분</h3>
    ${weekGoals(mon).map(g => goalRow(g, mk)).join("")}
    <form class="addg" data-add="week" data-period="${mon}"><input placeholder="＋ 이번 주 목표 (예: 영어 쉐도잉)" maxlength="40"><button class="btn">추가</button></form>
    <p class="note">목표마다 이번 주에 쓸 블럭 수를 정하고, 각 블럭에서 목표를 골라 연결하세요.</p></section>`;
}
function goalRow(g, parents){
  const lvl = g.level, mon = lvl === "week" ? g.period : null, u = mon ? goalUse(g, mon) : null;
  return `<div class="grow-row ${g.done ? "done" : ""}" data-gid="${g.id}" style="--g:${goalColor(g)}">
    <button class="gchk" data-gdone="${g.id}" aria-label="달성">${g.done ? "✓" : ""}</button>
    <input data-g="title" data-gid="${g.id}" value="${esc(g.title)}" maxlength="60">
    ${parents ? `<select data-g="parent_id" data-gid="${g.id}" title="상위 목표와 연결"><option value="">연결 없음</option>${parents.map(p => `<option value="${p.id}"${g.parent_id === p.id ? " selected" : ""}>↑ ${esc(p.title)}</option>`).join("")}</select>` : ""}
    ${lvl === "week" ? `<label class="tgt"><input type="number" min="0" max="42" inputmode="numeric" data-g="target" data-gid="${g.id}" value="${g.target ?? ""}" placeholder="0">블럭</label><span class="num use">${u.done}/${u.used}</span>` : ""}
    <button class="x" data-gdel="${g.id}" aria-label="삭제">×</button>
  </div>`;
}

// ---------- 화면: 목표 (연간 → 월간 → 주간) ----------
function goalsHtml(){
  const Y = S.goalYear, M = S.goalMonth || (Y === new Date().getFullYear() ? today().slice(0, 7) : `${Y}-01`);
  S.goalMonth = M;
  const years = S.goals.filter(g => g.level === "year" && g.period === String(Y)).sort((a, b) => a.sort - b.sort || String(a.created_at).localeCompare(String(b.created_at)));
  const months = Array.from({ length: 12 }, (_, i) => `${Y}-${pad(i + 1)}`);
  const mg = ym => S.goals.filter(g => g.level === "month" && g.period === ym);
  const [yy, mm] = M.split("-").map(Number);
  const mons = []; for (let d = monday(ds(new Date(yy, mm - 1, 1))); d <= ds(new Date(yy, mm, 0)); d = addD(d, 7)) mons.push(d);
  return `<div class="goals">
    <div class="wk-h"><button class="ib" data-year="${Y - 1}">‹</button><h2>${Y}년 목표 지도</h2><button class="ib" data-year="${Y + 1}">›</button></div>
    <p class="note center">연간 목표 → 월간 핵심 키워드 → 주간 블럭 배분 → 오늘의 6블럭으로 이어져요.</p>
    <div class="g3">
      <section class="card gcol"><h3><span class="step">1</span>연간 목표</h3>
        ${years.map(g => goalRow(g, null)).join("")}
        <form class="addg" data-add="year" data-period="${Y}"><input placeholder="＋ 올해 꼭 이룰 목표" maxlength="60"><button class="btn">추가</button></form></section>
      <section class="card gcol"><h3><span class="step">2</span>월간 핵심 키워드</h3>
        <div class="mgrid">${months.map(ym => `<button class="mcell${ym === M ? " sel" : ""}" data-month="${ym}"><b>${Number(ym.slice(5))}월</b>${mg(ym).map(g => `<i style="--g:${goalColor(g)}">${esc(g.title)}</i>`).join("")}</button>`).join("")}</div>
        <h4>${mm}월 키워드</h4>
        ${mg(M).map(g => goalRow(g, years)).join("")}
        <form class="addg" data-add="month" data-period="${M}"><input placeholder="＋ ${mm}월 핵심 키워드" maxlength="40"><button class="btn">추가</button></form></section>
      <section class="card gcol"><h3><span class="step">3</span>주간 블럭 배분 <small>${mm}월</small></h3>
        ${mons.map(mon => `<div class="wkbox"><h4><a href="#/week?d=${mon}">${pd(mon).getMonth() + 1}/${pd(mon).getDate()} 주</a> <small>${pctTxt(weekStat(mon).done, weekStat(mon).planned)}</small></h4>
          ${weekGoals(mon).map(g => goalRow(g, mg(M).concat(mg(mon.slice(0, 7))).filter((v, i, a) => a.indexOf(v) === i))).join("")}
          <form class="addg" data-add="week" data-period="${mon}"><input placeholder="＋ 주간 목표" maxlength="40"><button class="btn">추가</button></form></div>`).join("")}</section>
    </div></div>`;
}
function addGoal(level, period, title){
  title = title.trim(); if (!title) return;
  const g = { id: uuid(), user_id: S.user ? S.user.id : null, level, period: String(period), parent_id: null, title, color: "", target: level === "week" ? 3 : null, done: false, sort: S.goals.filter(x => x.level === level && x.period === String(period)).length, created_at: new Date().toISOString() };
  if (level === "month") { const ys = S.goals.filter(y => y.level === "year" && y.period === period.slice(0, 4)); if (ys.length === 1) g.parent_id = ys[0].id; }
  if (level === "week") { const yms = [period.slice(0, 7), addD(period, 6).slice(0, 7), S.view === "goals" ? S.goalMonth : ""]; const ms = S.goals.filter(y => y.level === "month" && yms.includes(y.period)); if (ms.length === 1) g.parent_id = ms[0].id; }
  S.goals.push(g); queue("planner_goals", g); paint();
}

// ---------- 설정 · 코치 모달 ----------
function openModal(html){ let m = $("#modal"); m.innerHTML = `<div class="mbg" data-act="close"></div><div class="mbox card">${html}</div>`; m.classList.add("on"); }
function closeModal(){ $("#modal").classList.remove("on"); $("#modal").innerHTML = ""; S.modal = null; }
function settingsHtml(){
  return `<h2>설정</h2>
    <p>${S.local ? "이 기기에만 저장하는 모드예요." : `로그인: <b>${esc(S.user && S.user.email)}</b><br><span class="note">아이폰·아이패드·맥에서 같은 계정으로 열면 실시간으로 맞춰져요.</span>`}</p>
    <div class="row"><span>화면</span><span><button class="chip${document.documentElement.dataset.theme !== "dark" ? " on" : ""}" data-theme="paper">종이</button> <button class="chip${document.documentElement.dataset.theme === "dark" ? " on" : ""}" data-theme="dark">다크</button></span></div>
    <div class="row"><span>반복 블럭 · 요일별 틀</span><button class="chip" data-act="routines">관리하기</button></div>
    <div class="row"><span>🔔 알림<br><small class="note">아침 계획 · 저녁 회고 · 블럭 시작 · 뽀모도로</small></span><button class="chip" data-act="notify">설정하기</button></div>
    <div class="row"><span>블럭 타이머</span><span><button class="chip${LS.get("b6:tmode", "free") !== "pomo" ? " on" : ""}" data-tmode="free">자유</button> <button class="chip${LS.get("b6:tmode", "free") === "pomo" ? " on" : ""}" data-tmode="pomo">🍅 뽀모도로</button></span></div>
    <div class="row"><span>뽀모도로 길이<br><small class="note">집중·휴식(분) · 과목마다 따로 정할 수도 있어요</small></span><span class="plen-set">${PLENS.map(p => `<button class="chip${plenTxt(LS.get("b6:plen", [25, 5])) === plenTxt(p) ? " on" : ""}" data-plen="${p.join(",")}">${plenTxt(p)}</button>`).join(" ")} <button class="chip${PLENS.some(p => plenTxt(p) === plenTxt(LS.get("b6:plen", [25, 5]))) ? "" : " on"}" data-plen="custom">${PLENS.some(p => plenTxt(p) === plenTxt(LS.get("b6:plen", [25, 5]))) ? "직접" : `직접 ${plenTxt(LS.get("b6:plen"))}`}</button></span></div>
    <div class="row"><span>마우스·손가락 필기</span><button class="chip${Ink.mode ? " on" : ""}" data-act="inkmode">${Ink.mode ? "켜짐" : "꺼짐"}</button></div>
    <div class="row"><span>손글씨 보정<br><small class="note">낮을수록 펜 끝 그대로 · 새로 쓰는 획부터 적용돼요</small></span><span>${[["끄기", 0], ["약하게", 1], ["강하게", 2]].map(([t, v]) => `<button class="chip${Ink.smooth === v ? " on" : ""}" data-smooth="${v}">${t}</button>`).join(" ")}</span></div>
    <div class="row"><span>펜슬 글씨를 글자로 바꾸지 않기<br><small class="note">아이패드 손글씨 입력(Scribble)이 필기를 가로채지 않게 해요</small></span><button class="chip${Ink.shield ? " on" : ""}" data-act="shield">${Ink.shield ? "켜짐" : "꺼짐"}</button></div>
    <div class="row"><span>💾 데이터 백업<br><small class="note">과목·블럭·필기·복습·오답·교재 필기를 파일 하나로 (PDF 파일 제외)${LS.get("b6:lastbak", "") ? ` · 마지막 ${md(LS.get("b6:lastbak"))}` : " · 아직 안 함"}</small></span><span><button class="chip" data-act="export">내보내기</button> <label class="chip">불러오기<input type="file" id="bk-import" accept="application/json,.json" hidden></label></span></div>
    <div class="row"><span>처음 시작 안내</span><span><button class="chip" data-act="onb">다시 보기</button> <button class="chip${LS.get("b6:cl-off", 0) ? "" : " on"}" data-act="cl-toggle">체크리스트 ${LS.get("b6:cl-off", 0) ? "꺼짐" : "켜짐"}</button></span></div>
    <p class="note">애플펜슬은 언제나 바로 써져요. 손바닥이 닿는 건 무시하고, 손가락으로는 화면을 넘길 수 있어요.</p>
    <div class="row"><span></span><span>${S.local ? `<button class="btn" data-act="logout">로그인하기</button>` : `<button class="btn" data-act="logout">로그아웃</button>`} <button class="btn primary" data-act="close">닫기</button></span></div>`;
}
function coachHtml(){
  const c = S.coach;
  return `<h2>✦ AI 코치 <small>${pd(S.day).getMonth() + 1}/${pd(S.day).getDate()}</small></h2>
    <p class="note">오늘 할 일을 줄마다 적으면 6블럭으로 나눠 주고, 꼭 지켜야 할 ★코어 블럭을 추천해요.</p>
    <textarea id="coach-in" rows="5" placeholder="기획서 초안 쓰기&#10;운동&#10;영어 쉐도잉 30분&#10;장보기, 빨래&#10;포트폴리오 수정">${esc(c ? c.tasks : "")}</textarea>
    <div class="row"><span></span><button class="btn primary" data-act="askcoach" ${S.coachBusy ? "disabled" : ""}>${S.coachBusy ? "배분하는 중…" : "6블럭으로 나누기"}</button></div>
    ${c ? `<div class="coach-out">${c.blocks.map(b => `<div class="cb t-${b.tag}"><span class="per">${SLOTS[b.slot]}</span><b>${b.tag === "core" ? "★ " : ""}${esc(b.keyword || "—")}</b><small>${esc([b.time_hint, b.detail].filter(Boolean).join(" · "))}</small>${b.reason ? `<em>${esc(b.reason)}</em>` : ""}</div>`).join("")}
      ${(c.overflow || []).length ? `<p class="note">못 넣은 일 → 미룬 일로: ${c.overflow.map(esc).join(", ")}</p>` : ""}
      ${c.tip ? `<p class="tip">💡 ${esc(c.tip)}</p>` : ""}
      <div class="row"><button class="btn" data-act="applyall">전부 덮어쓰기</button><button class="btn primary" data-act="applyempty">빈 블럭에만 넣기</button></div></div>` : ""}`;
}
function paintCoach(){ if (S.modal === "coach") { const v = ($("#coach-in") || {}).value; openModal(coachHtml()); if (v != null && !S.coach) $("#coach-in").value = v; } }

// ---------- 반복 블럭 ----------
const DOWS = [[1, "월"], [2, "화"], [3, "수"], [4, "목"], [5, "금"], [6, "토"], [0, "일"]];
const PRESETS = { 평일: [1, 2, 3, 4, 5], 주말: [0, 6], 매일: [0, 1, 2, 3, 4, 5, 6] };
// 같은 반복 · 같은 날이면 어느 기기에서 만들어도 같은 블럭 id → 두 번 생기지 않아요
function idFrom(str){
  const h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((seed, k) => { let x = seed ^ k; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i) + k; x = Math.imul(x, 0x01000193) >>> 0; } return x >>> 0; });
  const hex = h.map(n => n.toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${(8 + parseInt(hex[16], 16) % 4).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
async function loadRoutines(){
  if (S.local) { S.routines = Object.values(LOCAL.db().routines || {}); return; }
  const { data, error } = await sb.from("planner_routines").select("*").order("sort").order("created_at");
  if (error) return;
  const ids = new Set(data.map(r => r.id));
  S.routines = S.routines.filter(r => ids.has(r.id) || OB[kOf("planner_routines", r)]);
  data.forEach(r => ingestServer("planner_routines", r));
}
// 그날 블럭에 반복 블럭 채우기 (오늘·앞으로의 날만, 한 번만)
function seedDay(d){
  if (d < today()) return false;
  const dow = pd(d).getDay();
  const rs = S.routines.filter(r => r.active && (r.dows || []).includes(dow) && r.keyword.trim()).sort((a, b) => a.slot - b.slot || a.sort - b.sort);
  if (!rs.length) return false;
  const seeded = new Set(((S.days[d] || {}).seeded) || []);
  const todo = rs.filter(r => !seeded.has(r.id));
  if (!todo.length) return false;
  const a = dayBlocks(d), dr = ensureDay(d);
  for (const r of todo) {
    seeded.add(r.id);
    if (a.some(b => b && b.routine_id === r.id)) continue;
    const free = i => !a[i] || (!a[i].keyword.trim() && !strokesOf(a[i].ink).length);
    const slot = free(r.slot) ? r.slot : [0, 1, 2, 3, 4, 5].find(free);
    if (slot == null) { dr.inbox = [...(dr.inbox || []), { id: uuid().slice(0, 8), text: r.keyword, from: "반복" }]; continue; }
    const row = a[slot] || (a[slot] = { ...blankBlock(d, slot), id: idFrom(r.id + d) });
    Object.assign(row, { keyword: r.keyword, detail: r.detail, tag: r.tag, time_hint: r.time_hint, routine_id: r.id });
    queue("planner_blocks", row);
  }
  dr.seeded = [...seeded]; queue("planner_days", dr);
  return true;
}
function addRoutine(fields){
  const r = { id: uuid(), user_id: S.user ? S.user.id : null, keyword: "", detail: "", tag: "normal", slot: 0, dows: [1, 2, 3, 4, 5], time_hint: "", active: true, sort: S.routines.length, created_at: new Date().toISOString(), ...fields };
  S.routines.push(r); queue("planner_routines", r); return r;
}
async function delRoutine(id){
  S.routines = S.routines.filter(r => r.id !== id);
  if (S.local) { LOCAL.del("planner_routines", id); return; }
  delete OB[`planner_routines|${id}`]; delete BASE[`planner_routines|${id}`]; saveOB();
  const { error } = await sb.from("planner_routines").delete().eq("id", id);
  if (error) toast("삭제하지 못했어요: " + error.message);
}
function routinesHtml(){
  const rs = [...S.routines].sort((a, b) => a.slot - b.slot || a.sort - b.sort);
  const dowTxt = d => { const s = [...(d || [])].sort().join(); return Object.entries(PRESETS).find(([, v]) => [...v].sort().join() === s)?.[0] || DOWS.filter(([n]) => (d || []).includes(n)).map(([, t]) => t).join("·") || "요일 없음"; };
  return `<h2>↻ 반복 블럭</h2>
    <p class="note">정한 요일이 되면 그 칸에 자동으로 들어가요. 칸이 차 있으면 다음 빈 칸으로 가요. 그날 블럭을 지워도 다시 생기지 않아요.</p>
    <div class="rt-list">${rs.length ? rs.map(r => `<div class="rt${r.active ? "" : " off"}" data-rid="${r.id}">
      <div class="rt-top">
        <input data-r="keyword" data-rid="${r.id}" value="${esc(r.keyword)}" placeholder="행동 키워드" maxlength="40">
        <select data-r="slot" data-rid="${r.id}">${SLOTS.map((s, i) => `<option value="${i}"${r.slot === i ? " selected" : ""}>${s}</option>`).join("")}</select>
        <button class="chip${r.active ? " on" : ""}" data-ract="toggle" data-rid="${r.id}">${r.active ? "켜짐" : "꺼짐"}</button>
        <button class="x" data-ract="del" data-rid="${r.id}" aria-label="삭제">×</button>
      </div>
      <div class="rt-bot">
        <span class="dows">${DOWS.map(([n, t]) => `<button class="${(r.dows || []).includes(n) ? "on" : ""}" data-rdow="${n}" data-rid="${r.id}">${t}</button>`).join("")}</span>
        <span class="tags">${Object.entries(TAGS).map(([k, t]) => `<button class="tg tg-${k}${r.tag === k ? " on" : ""}" data-rtag="${k}" data-rid="${r.id}">${t}</button>`).join("")}</span>
        <input class="tm" data-r="time_hint" data-rid="${r.id}" value="${esc(r.time_hint)}" placeholder="시간" maxlength="20">
        <small class="note">${dowTxt(r.dows)}</small>
      </div></div>`).join("") : `<p class="note center">아직 없어요. 아래에서 추가하거나, 오늘 블럭을 틀로 저장해 보세요.</p>`}</div>
    <form class="addg" id="rt-add"><input placeholder="＋ 반복할 행동 (예: 운동, 영어 쉐도잉)" maxlength="40"><select id="rt-slot">${SLOTS.map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select><select id="rt-pre">${Object.keys(PRESETS).map(k => `<option>${k}</option>`).join("")}</select><button class="btn">추가</button></form>
    <div class="row"><button class="btn ghost" data-act="tpl-save">오늘(${WD[pd(S.day).getDay()]}) 블럭을 틀로 저장</button><button class="btn primary" data-act="close">닫기</button></div>`;
}
function saveTemplate(){
  const dow = pd(S.day).getDay(), rows = dayBlocks(S.day).filter(b => b && b.keyword.trim() && !b.routine_id);
  if (!rows.length) { toast("틀로 저장할 블럭이 없어요"); return; }
  rows.forEach(b => { const r = addRoutine({ keyword: b.keyword, detail: b.detail, tag: b.tag, slot: b.slot, dows: [dow], time_hint: b.time_hint }); b.routine_id = r.id; queue("planner_blocks", b); });
  const d = ensureDay(S.day); d.seeded = [...new Set([...(d.seeded || []), ...S.routines.map(r => r.id)])]; queue("planner_days", d);
  toast(`${rows.length}개를 매주 ${WD[dow]}요일 반복으로 저장했어요`);
  openModal(routinesHtml());
}

// ---------- 아침 계획 · 저녁 회고 ----------
const nowIso = () => new Date().toISOString();
function ritualState(){
  const d = S.days[S.day] || {}, h = new Date().getHours(), isToday = S.day === today();
  return { planned: !!d.planned_at, reviewed: !!d.reviewed_at, morningDue: isToday && h >= 5 && h < 13 && !d.planned_at, eveningDue: isToday && h >= 18 && !d.reviewed_at };
}
function ritualHtml(){
  const r = ritualState();
  if (r.morningDue) return `<button class="ritual due am" data-act="wiz-am"><span>☀︎</span><b>아침 계획 3분</b><small>어제 남은 일 정리 → 6블럭 채우기 → ★코어 고르기</small><em>시작 ›</em></button>`;
  if (r.eveningDue) return `<button class="ritual due pm" data-act="wiz-pm"><span>☾</span><b>저녁 회고 3분</b><small>블럭마다 완료·미룸 체크 → 한 줄 회고 → 내일 준비</small><em>시작 ›</em></button>`;
  return "";
}
function streak(){
  let n = 0, d = today();
  if (!(S.days[d] || {}).reviewed_at) d = addD(d, -1);
  while ((S.days[d] || {}).reviewed_at && n < 400) { n++; d = addD(d, -1); }
  return n;
}
const filled = d => dayBlocks(d).map((b, i) => ({ b, i })).filter(x => x.b && x.b.keyword.trim());
const dayFocus = d => (S.blocks[d] || []).reduce((t, b) => t + (b ? actualSec(b) : 0), 0);
function wizHtml(){
  const W = S.wiz, d = S.day, y = addD(d, -1);
  const steps = W.kind === "am" ? ["어제 정리", "6블럭 채우기", "★ 코어 고르기"] : ["블럭 체크", "하루 회고", "내일 준비"];
  const head = `<div class="wz-h"><h2>${W.kind === "am" ? "☀︎ 아침 계획" : "☾ 저녁 회고"} <small>${pd(d).getMonth() + 1}/${pd(d).getDate()} ${WD[pd(d).getDay()]}</small></h2>
    <ol class="wz-steps">${steps.map((s, i) => `<li class="${i === W.step ? "on" : i < W.step ? "done" : ""}">${s}</li>`).join("")}</ol></div>`;
  const nav = (last, nextLabel) => `<div class="row wz-nav"><button class="btn" data-act="${W.step ? "wiz-back" : "close"}">${W.step ? "‹ 이전" : "나중에"}</button><button class="btn primary" data-act="${last ? "wiz-done" : "wiz-next"}">${nextLabel || (last ? "완료" : "다음 ›")}</button></div>`;
  let body = "";
  if (W.kind === "am" && W.step === 0) {
    const left = filled(y).filter(x => x.b.status === "todo" || x.b.status === "doing");
    const ib = (S.days[d] || {}).inbox || [];
    body = `<p class="note">어제 못 끝낸 일과 미룬 일이에요. 오늘 할 것만 가져오세요.</p>
      ${left.length ? `<h4>어제 ${pd(y).getMonth() + 1}/${pd(y).getDate()} 남은 블럭</h4>${left.map(x => `<div class="wz-row"><span class="per">${SLOTS[x.i]}</span><b>${x.b.tag === "core" ? "★ " : ""}${esc(x.b.keyword)}</b><span><button class="chip" data-wy="take" data-i="${x.i}">오늘로</button> <button class="chip" data-wy="drop" data-i="${x.i}">놓아주기</button></span></div>`).join("")}` : ""}
      ${ib.length ? `<h4>미룬 일</h4>${ib.map(x => `<div class="wz-row"><span class="per">${esc(x.from === "반복" ? "반복" : x.from === "AI" ? "AI" : "미룸")}</span><b>${esc(x.text)}</b><span><button class="chip" data-place="${esc(x.id)}">블럭에 넣기</button> <button class="chip" data-unbox="${esc(x.id)}">지우기</button></span></div>`).join("")}` : ""}
      ${!left.length && !ib.length ? `<div class="wz-empty">✨ 어제 남은 일이 없어요. 깔끔하게 시작해요!</div>` : ""}
      ${nav(false)}`;
  } else if (W.kind === "am" && W.step === 1) {
    body = `<p class="note">시간보다 <b>행동 키워드</b>를 먼저 적어요. 한 블럭은 2~3시간짜리 큰 덩어리예요.</p>
      <div class="wz-blocks">${SLOTS.map((s, i) => { const b = dayBlocks(d)[i]; return `<div class="wz-b t-${b ? b.tag : "normal"}"><span class="per">${s}</span><input data-f="keyword" data-i="${i}" value="${esc(b && b.keyword)}" placeholder="${i % 2 ? "" : PERIODS[i / 2][0] + " 첫 블럭 — "}행동 키워드" maxlength="40"><span class="tags">${Object.entries(TAGS).map(([k, t]) => `<button class="tg tg-${k}${(b ? b.tag : "normal") === k ? " on" : ""}" data-wtag="${k}" data-i="${i}">${k === "core" ? "★" : t}</button>`).join("")}</span></div>`; }).join("")}</div>
      <div class="row"><button class="btn ai" data-act="coach">✦ 할 일 목록으로 AI가 채우기</button><span></span></div>
      ${nav(false)}`;
  } else if (W.kind === "am" && W.step === 2) {
    const f = filled(d), core = f.filter(x => x.b.tag === "core").length;
    body = `<p class="note">오늘 무슨 일이 있어도 지킬 블럭 1~2개를 ★코어로 골라요.</p>
      ${f.length ? `<div class="wz-core">${f.map(x => `<button class="${x.b.tag === "core" ? "on" : ""}" data-wcore="${x.i}"><span class="per">${SLOTS[x.i]}</span><b>${esc(x.b.keyword)}</b><i>★</i></button>`).join("")}</div>` : `<div class="wz-empty">먼저 블럭을 채워 주세요.</div>`}
      ${core > 2 ? `<p class="warn">코어가 ${core}개예요. 2개 이하일 때 지킬 확률이 높아요.</p>` : ""}
      <label class="wz-focus"><span>오늘의 한 줄</span><input data-day="focus" value="${esc((S.days[d] || {}).focus)}" placeholder="오늘 가장 중요한 한 가지는?" maxlength="80"></label>
      ${nav(true, "계획 완료 ✓")}`;
  } else if (W.kind === "pm" && W.step === 0) {
    const f = filled(d).filter(x => x.b.status !== "moved");
    body = `<p class="note">블럭마다 어떻게 됐는지 골라 주세요. 한 줄 회고(C)는 짧게, 솔직하게.</p>
      ${f.length ? f.map(x => `<div class="wz-check t-${x.b.tag}"><div class="wz-row"><span class="per">${SLOTS[x.i]}</span><b>${x.b.tag === "core" ? "★ " : ""}${esc(x.b.keyword)}</b>
        <span class="sts">${[["done", "완료"], ["moved", "내일로"], ["skip", "못 함"]].map(([k, t]) => `<button class="sb sb-${k}${x.b.status === k ? " on" : ""}" data-wst="${k}" data-i="${x.i}">${t}</button>`).join("")}</span></div>
        <label class="pdca"><b>C</b><input data-f="check_note" data-i="${x.i}" value="${esc(x.b.check_note)}" placeholder="어땠나요?" maxlength="80"></label></div>`).join("") : `<div class="wz-empty">오늘 적힌 블럭이 없어요.</div>`}
      ${filled(d).filter(x => x.b.status === "moved").length ? `<p class="note">→ 이미 내일로 미룬 블럭 ${filled(d).filter(x => x.b.status === "moved").length}개</p>` : ""}
      ${nav(false)}`;
  } else if (W.kind === "pm" && W.step === 1) {
    const dd = S.days[d] || {};
    body = `<p class="note">오늘 하루를 한 번에 돌아봐요.</p>
      <div class="moods">${["😣", "😕", "🙂", "😊", "🤩"].map((m, i) => `<button data-mood="${i + 1}" class="${dd.mood === i + 1 ? "on" : ""}">${m}</button>`).join("")}</div>
      <textarea data-day="review" rows="4" placeholder="잘한 것 · 아쉬운 것 · 내일 바꿀 한 가지 (Act)">${esc(dd.review)}</textarea>
      ${nav(false)}`;
  } else {
    const st = dayStat(d), t = addD(d, 1), tf = filled(t), sk = streak() + ((S.days[d] || {}).reviewed_at ? 0 : 1);
    body = `<div class="wz-sum">
        <div><b>${pctTxt(st.done, st.planned)}</b><small>블럭 완료 ${st.done}/${st.planned}</small></div>
        <div><b>${pctTxt(st.coreDone, st.core)}</b><small>★ 코어 사수 ${st.coreDone}/${st.core}</small></div>
        <div><b>${sk}일</b><small>연속 회고</small></div>
        ${dayFocus(d) ? `<div><b>${fmtDur(dayFocus(d))}</b><small>⏱ 집중 시간</small></div>` : ""}</div>
      <h4>내일 ${pd(t).getMonth() + 1}/${pd(t).getDate()} ${WD[pd(t).getDay()]} 미리 보기</h4>
      ${tf.length ? `<div class="wz-tmr">${tf.map(x => `<span class="t-${x.b.tag}">${SLOTS[x.i]} · ${esc(x.b.keyword)}</span>`).join("")}</div>` : `<p class="note">내일 블럭은 아직 비어 있어요. 아침에 3분이면 채울 수 있어요.</p>`}
      ${nav(true, "회고 완료 ✓")}`;
  }
  return head + `<div class="wz-body">${body}</div>`;
}
function openWiz(kind){ S.wiz = { kind, step: 0 }; S.modal = "wiz"; openModal(wizHtml()); $(".mbox").classList.add("wz"); }
function repaintWiz(){ if (S.modal !== "wiz") return; const box = $(".mbox"), sc = box ? box.scrollTop : 0; openModal(wizHtml()); $(".mbox").classList.add("wz"); $(".mbox").scrollTop = sc; }
async function wizAction(A, t){
  const d = S.day, y = addD(d, -1);
  if (A.wy) {
    const row = dayBlocks(y)[Number(A.i)]; if (!row) return;
    if (A.wy === "take") {
      const a = dayBlocks(d), free = a.findIndex(b => !b || !b.keyword.trim());
      if (free < 0) { const dd = ensureDay(d); dd.inbox = [...(dd.inbox || []), { id: uuid().slice(0, 8), text: row.keyword, from: y }]; queue("planner_days", dd); toast("빈 블럭이 없어 '미룬 일'에 넣었어요"); }
      else { const n = ensureBlock(d, free); Object.assign(n, { keyword: row.keyword, detail: row.detail, tag: row.tag, goal_id: row.goal_id, status: "todo" }); queue("planner_blocks", n); toast(`${SLOTS[free]} 블럭으로 가져왔어요`); }
      row.status = "moved"; row.moved_to = d;
    } else { row.status = "skip"; }
    queue("planner_blocks", row); repaintWiz(); return;
  }
  if (A.wtag) { const row = ensureBlock(d, Number(A.i)); row.tag = A.wtag; queue("planner_blocks", row); repaintWiz(); return; }
  if (A.wcore) { const row = ensureBlock(d, Number(A.wcore)); row.tag = row.tag === "core" ? "normal" : "core"; queue("planner_blocks", row); repaintWiz(); return; }
  if (A.wst) {
    const i = Number(A.i), row = ensureBlock(d, i);
    if (A.wst === "moved") { if (row.status !== "moved") await moveToTomorrow(row); }
    else { row.status = row.status === A.wst ? "todo" : A.wst; row.moved_to = null; queue("planner_blocks", row); }
    repaintWiz(); return;
  }
  switch (A.act) {
    case "wiz-next": S.wiz.step++; repaintWiz(); break;
    case "wiz-back": S.wiz.step--; repaintWiz(); break;
    case "wiz-done": {
      const dd = ensureDay(d);
      if (S.wiz.kind === "am") { dd.planned_at = nowIso(); toast("좋아요, 오늘 6블럭 준비 완료!"); }
      else { dd.reviewed_at = nowIso(); toast(`회고 완료 · ${streak()}일 연속이에요`); }
      queue("planner_days", dd); closeModal(); paint(); break;
    }
  }
}

// ---------- 로그인 ----------
function loginHtml(){
  return `<div class="login card"><span class="mark big">${MARK}</span><h1>${APP_NAME}</h1>
    ${sb ? `<form id="login"><input id="em" type="email" placeholder="이메일" autocomplete="username" required><input id="pw" type="password" placeholder="비밀번호" autocomplete="current-password" required><button class="btn primary">로그인</button></form>
    <p class="note">Money·Life Hub와 같은 계정이에요.</p>` : ""}
    <button class="btn ghost" data-act="local">로그인 없이 이 기기에서만 쓰기</button></div>`;
}

// ---------- 그리기 ----------
function paint(){
  const app = $("#app");
  if (Ink.selApi) Ink.selApi.clearSel();
  document.body.dataset.layout = layout();
  if (!S.ready) { app.innerHTML = `<div class="boot"><span class="mark big">${MARK}</span></div>`; return; }
  if (!S.user && !S.local) { app.innerHTML = loginHtml(); return; }
  const L = layout();
  const body = S.view === "week" ? weekHtml() : S.view === "month" ? monthHtml() : S.view === "goals" ? goalsHtml() : S.view === "books" ? booksHtml() : dayHtml();
  app.innerHTML = `${topHtml()}<main class="wrap v-${S.view}">${body}</main>${L === "phone" ? bottomHtml() : ""}`;
  $("#inbox") && ($("#inbox").innerHTML = inboxHtml());
  mountInk();
  if (S.view === "books" && S.bookId) mountReader();
  setSync(S.sync);
  refreshHud(); paintFocus();
}
// 입력 중이면 통째로 다시 그리지 않아요
function paintSoft(){
  const a = document.activeElement;
  if (a && a.matches && a.matches("input,textarea,select") && $("#app").contains(a)) {
    if (S.view === "day") { refreshSide(); }
    if (S.view === "month") refreshMonth();
    return;
  }
  if (S.view === "day") { refreshSide(); paintBlocks(); patchDay(); }
  else if (S.view === "month") refreshMonth();
  else if (S.view === "books") { if (!S.bookId) paint(); }
  else paint();
}
function refreshSide(){
  const mon = monday(S.day);
  $$(".report").forEach(el => { el.outerHTML = reportHtml(mon); });
  const ring = $(".ring"); if (ring) { const st = dayStat(S.day); ring.style.setProperty("--p", st.planned ? st.done / st.planned : 0); ring.innerHTML = `<b>${st.done}<small>/${st.planned || 6}</small></b>`; }
  const cal = $(".cal"); if (cal && layout() === "mac") { const side = cal.parentElement; side.innerHTML = calHtml(); }
}
function paintBlocks(){
  const box = $("#blocks"); if (!box) return;
  $$(".blk", box).forEach(card => {
    const i = Number(card.dataset.slot);
    if (card.contains(document.activeElement) || card.querySelector(".sheet")._ink?.busy()) {   // 입력 중인 블럭은 필기만 갱신
      const b = (S.blocks[S.day] || [])[i]; const s = card.querySelector(".sheet"); s._ink && s._ink.setDoc(b && b.ink); return;
    }
    const tmp = document.createElement("div"); tmp.innerHTML = blockHtml(i); card.replaceWith(tmp.firstElementChild);
  });
  mountInk(box);
  refreshSide();
}
function patchDay(){
  const d = S.days[S.day] || {};
  $$("[data-day]").forEach(el => { if (el !== document.activeElement && el.value !== (d[el.dataset.day] || "")) el.value = d[el.dataset.day] || ""; });
  $$("[data-mood]").forEach(b => b.classList.toggle("on", Number(b.dataset.mood) === d.mood));
  const ib = $("#inbox"); if (ib) ib.innerHTML = inboxHtml();
  paintRecall(); paintDday(); paintStart();
  $$('.sheet[data-ink="day"], .sheet[data-ink="note"]').forEach(s => s._ink && s._ink.setDoc(s.dataset.ink === "day" ? d.ink : d.note_ink));
}
function mountInk(root = document){
  $$(".sheet[data-ink]", root).forEach(el => {
    if (el._ink) return;
    const kind = el.dataset.ink, day = S.day;
    if (kind === "blk") {
      const i = Number(el.dataset.i), b = (S.blocks[day] || [])[i];
      attach(el, { key: b ? "b:" + b.id : `b:${day}:${i}`, doc: b && b.ink, ar: BLOCK_AR, onChange: doc => { const row = ensureBlock(day, i); row.ink = doc; queue("planner_blocks", row); } });
    } else {
      if (kind === "month") {
        const first = el.dataset.first, d = S.days[first] || {};
        attach(el, { key: `month:${first}`, doc: d.month_ink, ar: MONTH_AR, onChange: doc => { const row = ensureDay(first); row.month_ink = doc; queue("planner_days", row); } });
        return;
      }
      const d = S.days[day] || {}, f = kind === "day" ? "ink" : "note_ink";
      attach(el, { key: `${kind}:${day}`, doc: d[f], ar: kind === "day" ? FOCUS_AR : NOTE_AR, multi: kind === "note", onPages: kind === "note" ? notePages : null, onChange: doc => { const row = ensureDay(day); row[f] = doc; queue("planner_days", row); } });
    }
  });
}
Ink.on(() => {
  $$(".inkbar").forEach(el => { el.outerHTML = inkbarHtml(); });
  const b = $('.bottom [data-act="inkpanel"]'); if (b) b.classList.toggle("on", Ink.mode);
});

// ---------- 블럭 타이머 ----------
// 블럭마다 sessions [{s, e, m}]를 기록해요. 진행 중 세션(e=null)은 모든 기기에서 같이 보여요.
const POMO = 25 * 60, BRK = 5 * 60;
// 세션 길이: 뽀모도로 세션마다 l(집중 분)·r(휴식 분)을 기록해요. 예전 세션은 25·5.
const PLENS = [[25, 5], [50, 10], [90, 20]];
const pomoSec = o => (Number(o && o.l) || 25) * 60;
const restSec = o => (Number(o && o.r) || 5) * 60;
function plenFor(b){
  const sj = subjOf(b);
  if (sj && sj.session_min) return [sj.session_min, sj.rest_min || Math.max(5, Math.round(sj.session_min / 5))];
  const v = LS.get("b6:plen", [25, 5]); return Array.isArray(v) && v[0] ? v : [25, 5];
}
const plenTxt = ([l, r]) => `${l}·${r}`;
const sess = b => Array.isArray(b && b.sessions) ? b.sessions : [];
const openSess = b => sess(b).find(x => !x.e);
const secOf = x => Math.max(0, ((x.e ? Date.parse(x.e) : Date.now()) - Date.parse(x.s)) / 1000);
const grossSec = b => sess(b).reduce((t, x) => t + secOf(x), 0);              // 타이머가 돈 시간
const dists = b => Array.isArray(b && b.distractions) ? b.distractions : [];
const openDist = b => dists(b).find(x => !x.e);
const distSec = b => dists(b).reduce((t, x) => t + secOf(x), 0);
const actualSec = b => Math.max(0, grossSec(b) - distSec(b));                       // 순공 시간 (딴짓 뺌)
const pomoRounds = b => sess(b).filter(x => x.m === "pomo" && x.e && secOf(x) >= pomoSec(x) - 5).length;
// 시간 칸에서 계획 분 읽기: "09:00-11:30", "9-11", "90분", "1.5시간", "2h"
function planMin(b){
  const t = String((b && b.time_hint) || "").trim(); if (!t) return 0;
  let m = t.match(/(\d{1,2})(?::(\d{2}))?\s*[-~–]\s*(\d{1,2})(?::(\d{2}))?/);
  if (m) { const a = +m[1] * 60 + (+m[2] || 0), c = +m[3] * 60 + (+m[4] || 0); return c > a ? c - a : c + 1440 - a; }
  m = t.match(/([\d.]+)\s*(h|시간)/i); if (m) return Math.round(parseFloat(m[1]) * 60);
  m = t.match(/(\d+)\s*(m|분)/i); if (m) return +m[1];
  return 0;
}
const fmtClock = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${pad(m)}:${pad(x)}` : `${pad(m)}:${pad(x)}`; };
const fmtDur = s => { const m = Math.round(s / 60); if (m < 60) return `${m}분`; const h = Math.floor(m / 60), r = m % 60; return r ? `${h}시간 ${r}분` : `${h}시간`; };
function allBlocks(){ const out = []; for (const a of Object.values(S.blocks)) for (const b of a) if (b) out.push(b); return out; }
const allRunning = () => allBlocks().filter(b => openSess(b));
const findById = id => allBlocks().find(b => b.id === id);
const tickText = b => { const o = openSess(b); return o && o.m === "pomo" ? fmtClock(pomoSec(o) - secOf(o)) : fmtClock(actualSec(b)); };
const nowIsoT = () => new Date(Date.now()).toISOString();

function endDist(b, at){ const x = openDist(b); if (!x) return false; x.e = at || nowIsoT(); b.distractions = dists(b).slice(-120); return true; }
function stopSess(b, at, quiet){ const o = openSess(b); if (!o) return; o.e = at || nowIsoT(); endDist(b, o.e); if (!quiet) askRate(b, o); b.sessions = sess(b).slice(-60); queue("planner_blocks", b); }
function startTimer(b, mode){
  if (!b.keyword.trim()) { toast("먼저 행동 키워드를 적어 주세요"); return; }
  allRunning().forEach(x => { if (x !== b) stopSess(x); });   // 한 번에 하나만
  if (openSess(b)) return;
  mode = mode || LS.get("b6:tmode", "free");
  if (mode === "pomo" && "Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  const [pl, pr] = plenFor(b);
  b.sessions = [...sess(b), mode === "pomo" ? { s: nowIsoT(), e: null, m: mode, l: pl, r: pr } : { s: nowIsoT(), e: null, m: mode }];
  if (b.status !== "done") { b.status = "doing"; b.moved_to = null; }
  S.brk = null; queue("planner_blocks", b); timerChanged();
}
function pauseTimer(b){ stopSess(b); timerChanged(); }
function finishTimer(b){
  stopSess(b); b.status = "done"; b.moved_to = null; queue("planner_blocks", b);
  const a = actualSec(b), p = planMin(b);
  toast(a >= 60 ? `완료! ${fmtDur(a)} 집중했어요${p ? ` (계획 ${fmtDur(p * 60)})` : ""}` : "완료!");
  S.brk = null; S.focus = false; timerChanged();
}
function togglePomo(b){
  const o = openSess(b);
  if (!o) { const m = LS.get("b6:tmode", "free") === "pomo" ? "free" : "pomo"; LS.set("b6:tmode", m); toast(m === "pomo" ? `🍅 뽀모도로(${plenFor(b)[0]}분 집중 · ${plenFor(b)[1]}분 휴식)로 시작해요` : "자유 타이머로 시작해요"); paintFocus(); return; }
  if (o.m === "pomo") { o.m = "free"; queue("planner_blocks", b); LS.set("b6:tmode", "free"); }
  else { stopSess(b, null, true); b.sessions.push({ s: nowIsoT(), e: null, m: "pomo", l: plenFor(b)[0], r: plenFor(b)[1] }); queue("planner_blocks", b); LS.set("b6:tmode", "pomo"); }
  timerChanged();
}
function timerChanged(){ if (S.view === "day") paintBlocks(); refreshHud(); paintFocus(); paintNet(); tick(true); }

// 소리 · 알림
let actx = null;
function chime(){
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    [523.25, 659.25, 783.99].forEach((f, i) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      const t = actx.currentTime + i * 0.18; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6); o.start(t); o.stop(t + 0.65); });
  } catch (e) {}
  if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
}
function notifyLocal(title, body){
  toast(`${title} · ${body}`);
  try { if (document.hidden && !LS.get("b6:push", false) && "Notification" in window && Notification.permission === "granted") new Notification(title, { body, icon: "icons/icon-192.png", tag: "inkday-timer" }); } catch (e) {}
}

// 1초마다: 숫자만 바꿔요 (화면 전체를 다시 그리지 않음)
let lastRun = "";
function tick(force){
  const run = allRunning();
  run.forEach(b => {
    const o = openSess(b);
    if (o.m === "pomo" && secOf(o) >= pomoSec(o)) {
      o.e = new Date(Date.parse(o.s) + pomoSec(o) * 1000).toISOString(); endDist(b, o.e); queue("planner_blocks", b); askRate(b, o);
      S.brk = { until: Date.now() + restSec(o) * 1000, id: b.id };
      chime(); notifyLocal(`🍅 ${pomoSec(o) / 60}분 집중 끝!`, `${restSec(o) / 60}분 쉬고 다음 라운드를 시작해요`);
      timerChanged();
    }
  });
  if (S.brk && !S.brk.over && Date.now() >= S.brk.until) { S.brk.over = true; chime(); notifyLocal("☕ 휴식 끝", "다음 라운드를 시작할까요?"); refreshHud(); paintFocus(); }
  const key = allRunning().map(b => b.id).join() + (S.brk ? "b" : "");
  if (key !== lastRun && !force) { lastRun = key; refreshHud(); if (S.view === "day") paintBlocks(); paintFocus(); }
  lastRun = key;
  $$("[data-tick]").forEach(el => { const b = findById(el.dataset.tick); if (b) el.textContent = tickText(b); });
  $$("[data-dtick]").forEach(el => { const b = findById(el.dataset.dtick), x = b && openDist(b); if (x) el.textContent = fmtClock(secOf(x)); });
  if (run.length && Date.now() - (S.netT || 0) > 30000) { S.netT = Date.now(); paintNet(); }
  const bt = $("#brk-t"); if (bt && S.brk) bt.textContent = fmtClock((S.brk.until - Date.now()) / 1000);
  const ring = $("#fo-ring"); if (ring) { const b = findById(ring.dataset.id); if (b) ring.style.setProperty("--p", ringP(b)); }
  const r0 = allRunning()[0];
  document.title = r0 ? `● ${tickText(r0)} · ${r0.keyword}` : S.brk ? `☕ ${S.brk.over ? "휴식 끝" : fmtClock((S.brk.until - Date.now()) / 1000)} · Inkday` : "Inkday";
}
setInterval(() => tick(false), 1000);
function ringP(b){ const o = openSess(b); if (o && o.m === "pomo") return Math.min(1, secOf(o) / pomoSec(o)); const p = planMin(b); return p ? Math.min(1, actualSec(b) / 60 / p) : 0; }

// 진행 중 막대 (상단 / 아이폰은 하단)
function hudHtml(){
  const b = allRunning()[0];
  if (b) {
    const o = openSess(b), pm = planMin(b);
    return `<div class="hud on"><span class="pulse"></span>
      <button class="hud-k" data-act="focus" data-id="${b.id}"><small>${subjOf(b) ? `${esc(subjOf(b).name)} · ` : ""}${b.day === today() ? "" : `${pd(b.day).getMonth() + 1}/${pd(b.day).getDate()} · `}${SLOTS[b.slot]}${o.m === "pomo" ? ` · 🍅 ${pomoRounds(b) + 1}라운드` : ""}</small><b>${esc(b.keyword)}</b></button>
      ${openDist(b) ? `<button class="hud-d on" data-dist="end" data-id="${b.id}" title="돌아왔어요">📵 <span class="num" data-dtick="${b.id}">${fmtClock(secOf(openDist(b)))}</span> 복귀</button>` : `<span class="hud-t num" data-tick="${b.id}">${tickText(b)}</span><button class="hud-d" data-dist="pick" data-id="${b.id}" title="딴짓 기록">📵</button>`}
      ${pm ? `<span class="hud-p">계획 ${fmtDur(pm * 60)}</span>` : ""}
      <button class="ib" data-tmr="pause" data-id="${b.id}" title="일시정지">⏸</button><button class="ib" data-tmr="done" data-id="${b.id}" title="완료">✓</button><button class="ib" data-act="focus" data-id="${b.id}" title="집중 화면">⤢</button></div>`;
  }
  if (S.brk) {
    const b = findById(S.brk.id);
    return `<div class="hud brk"><span class="cup">☕</span><b>${S.brk.over ? "휴식 끝! 다음 라운드?" : "쉬는 시간"}</b>${S.brk.over ? "" : `<span class="hud-t num" id="brk-t">${fmtClock((S.brk.until - Date.now()) / 1000)}</span>`}
      ${b ? `<button class="btn primary" data-tmr="next" data-id="${b.id}">🍅 다음 라운드</button>` : ""}<button class="ib" data-act="brk-x" title="닫기">×</button></div>`;
  }
  return "";
}
function refreshHud(){ const h = $("#hud"); if (h) h.innerHTML = hudHtml(); }

// 집중 화면 (전체 화면 · 화면 꺼짐 방지)
let wake = null;
async function keepAwake(on){
  try { if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } if (!on && wake) { await wake.release(); wake = null; } } catch (e) {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.focus) keepAwake(true); });
function paintFocus(){
  const el = $("#focus"); if (!el) return;
  if (!S.focus) { el.classList.remove("on"); el.innerHTML = ""; keepAwake(false); return; }
  const b = allRunning()[0] || findById(S.focusId);
  if (!b) { S.focus = false; paintFocus(); return; }
  S.focusId = b.id;
  const o = openSess(b), pm = planMin(b), a = actualSec(b), pomo = o ? o.m === "pomo" : LS.get("b6:tmode", "free") === "pomo";
  el.innerHTML = `<div class="fo t-${b.tag}">
    <button class="ib fo-x" data-act="focus-x" title="닫기">×</button>
    <small class="fo-slot">${subjOf(b) ? `<i class="sjdot" style="--g:${esc(subjOf(b).color)}"></i>${esc(subjOf(b).name)} · ` : ""}${SLOTS[b.slot]}${b.tag === "core" ? " · ★ 코어" : ""}</small>
    <h2>${esc(b.keyword)}</h2>
    <div class="fo-ring" id="fo-ring" data-id="${b.id}" style="--p:${ringP(b)}"><div>
      ${S.brk && !o ? `<b class="num" id="brk-t">${fmtClock((S.brk.until - Date.now()) / 1000)}</b><small>${S.brk.over ? "휴식 끝" : "☕ 쉬는 시간"}</small>`
        : `<b class="num" data-tick="${b.id}">${tickText(b)}</b><small>${o ? (openDist(b) ? "📵 딴짓 중 · 순공 멈춤" : o.m === "pomo" ? `🍅 ${pomoRounds(b) + 1}라운드 · 남은 시간` : "순공 시간") : "일시정지"}</small>`}
    </div></div>
    <p class="fo-sub">순공 ${fmtDur(a)}${dists(b).length ? ` · 딴짓 ${dists(b).length}회 ${fmtSec(distSec(b))}` : ""}${pm ? ` · 계획 ${fmtDur(pm * 60)}` : ""}${pomoRounds(b) ? ` · 🍅×${pomoRounds(b)}` : ""}</p>
    <div class="fo-btns">
      ${o ? `<button class="btn" data-tmr="pause" data-id="${b.id}">⏸ 일시정지</button>` : S.brk && S.brk.id === b.id ? `<button class="btn primary" data-tmr="next" data-id="${b.id}">🍅 다음 라운드</button>` : `<button class="btn primary" data-tmr="resume" data-id="${b.id}">▶ 계속</button>`}
      <button class="btn" data-tmr="pomo" data-id="${b.id}">${pomo ? `🍅 뽀모도로 ${plenTxt(o && o.m === "pomo" ? [o.l || 25, o.r || 5] : plenFor(b))}` : "🍅 뽀모도로"}</button>
      <button class="btn done" data-tmr="done" data-id="${b.id}">✓ 완료</button>
    </div>
    ${pomo ? plenPickHtml(b, o) : ""}
    ${o ? distBoxHtml(b) : ""}
    ${b.detail ? `<p class="fo-detail">${esc(b.detail)}</p>` : ""}
  </div>`;
  el.classList.add("on"); keepAwake(true);
}
function timerClick(A){
  const b = A.id ? findById(A.id) : ensureBlock(S.day, Number(A.i)); if (!b) return;
  if (A.tmr === "start" || A.tmr === "resume") startTimer(b);
  else if (A.tmr === "pause") pauseTimer(b);
  else if (A.tmr === "done") finishTimer(b);
  else if (A.tmr === "next") { S.brk = null; startTimer(b, "pomo"); }
  else if (A.tmr === "pomo") togglePomo(b);
}
function focusWeek(mon){
  const per = [0, 1, 2].map(() => ({ plan: 0, act: 0 }));
  for (let i = 0; i < 7; i++) (S.blocks[addD(mon, i)] || []).forEach(b => { if (!b || !b.keyword.trim()) return; const p = per[Math.floor(b.slot / 2)]; p.plan += planMin(b) * 60; p.act += actualSec(b); });
  return per;
}

// ---------- 알림 (웹 푸시) ----------
// 서버(planner-push 함수)가 매분 확인해서 보내요 → 앱을 닫아 둬도 와요.
// 아이폰·아이패드는 Safari에서 '홈 화면에 추가'한 앱으로 열었을 때만 받을 수 있어요 (iOS 16.4+).
const VAPID_PUB = "BNPzJQvyLIXhNSgXdgIXIO0ikxrmkNyQ8J6PI_kW4MDafpnfcq5pFqYE6g53VbsQED4siqOXeWdXE0Ya9jo1-KY";
const NDEF = { am_on: true, am_time: "08:00", pm_on: true, pm_time: "21:30", blk_on: true, blk_lead: 5, pomo_on: true };
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushOK = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const b64u = s => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function pushSub(){ if (!pushOK()) return null; const reg = await navigator.serviceWorker.ready; return reg.pushManager.getSubscription(); }
async function loadNotify(){
  S.nSub = !!(await pushSub().catch(() => null));
  LS.set("b6:push", S.nSub);
  if (!sb || S.local) return;
  const { data } = await sb.from("planner_notify").select("*").maybeSingle();
  S.notify = { ...NDEF, ...(data || {}) };
}
async function saveNotify(patch){
  S.notify = { ...(S.notify || NDEF), ...patch };
  const { error } = await sb.from("planner_notify").upsert({ user_id: S.user.id, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Seoul", ...patch, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) toast("알림 설정을 저장하지 못했어요: " + error.message);
}
async function enablePush(){
  if (S.local || !S.user) { toast("알림은 로그인하면 쓸 수 있어요"); return; }
  if (!pushOK()) { toast(isIOS() && !standalone() ? "홈 화면에 추가한 앱으로 열어야 알림을 켤 수 있어요" : "이 브라우저는 알림을 지원하지 않아요"); return; }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { toast("알림이 허용되지 않았어요 · 기기 설정에서 Inkday 알림을 켜 주세요"); return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUB) });
    const j = sub.toJSON();
    const { error } = await sb.from("planner_push_subs").upsert({ user_id: S.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, ua: navigator.userAgent.slice(0, 200) }, { onConflict: "endpoint" });
    if (error) throw error;
    await saveNotify({});   // 시간대 저장 + 기본 설정 만들기
    S.nSub = true; LS.set("b6:push", true);
    toast("이 기기에서 알림을 켰어요");
  } catch (e) { toast("알림을 켜지 못했어요: " + (e.message || e)); }
}
async function disablePush(){
  try {
    const sub = await pushSub();
    if (sub) { await sb.from("planner_push_subs").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
  } catch (e) {}
  S.nSub = false; LS.set("b6:push", false); toast("이 기기 알림을 껐어요");
}
async function testPush(){
  try {
    const r = await fetch(CFG.supabaseUrl + "/functions/v1/planner-push", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await token(), apikey: CFG.supabaseAnonKey }, body: JSON.stringify({ mode: "test" }) });
    const j = await r.json();
    toast(r.ok ? `테스트 알림을 보냈어요 (기기 ${j.sent}/${j.devices})` : j.error || "보내지 못했어요");
  } catch (e) { toast("보내지 못했어요: " + e.message); }
}
function notifyHtml(){
  const N = S.notify || NDEF, on = S.nSub;
  const sw = (k, label, sub) => `<div class="row nrow"><span>${label}${sub ? `<br><small class="note">${sub}</small>` : ""}</span><button class="tgl${N[k] ? " on" : ""}" data-nk="${k}" aria-pressed="${!!N[k]}"><i></i></button></div>`;
  let dev;
  if (S.local || !S.user) dev = `<p class="note">알림은 로그인해야 쓸 수 있어요. (서버가 시간에 맞춰 보내 줘요)</p>`;
  else if (!pushOK()) dev = isIOS() && !standalone()
    ? `<div class="nguide"><b>아이폰·아이패드에서 알림 받는 법</b><ol><li>Safari에서 이 페이지를 열고 <b>공유 버튼 ⬆︎</b>을 눌러요</li><li><b>홈 화면에 추가</b>를 눌러요</li><li>홈 화면의 <b>Inkday 아이콘</b>으로 열고, 여기서 알림을 켜요</li></ol></div>`
    : `<p class="note">이 브라우저는 알림을 지원하지 않아요.</p>`;
  else dev = `<div class="row"><span>이 기기 알림<br><small class="note">${on ? "켜짐 · 앱을 닫아 둬도 와요" : Notification.permission === "denied" ? "기기 설정에서 알림이 막혀 있어요" : "꺼짐"}</small></span><span>${on ? `<button class="chip" data-act="n-test">테스트</button> <button class="btn" data-act="n-off">끄기</button>` : `<button class="btn primary" data-act="n-on">🔔 알림 켜기</button>`}</span></div>`;
  return `<h2>🔔 알림</h2>${dev}
    ${S.user && !S.local ? `<h4>받을 알림 <small class="note">모든 기기 공통</small></h4>
    <div class="ngrid">
      ${sw("am_on", "☀︎ 아침 계획", "아직 계획을 안 했으면 알려 줘요")}<input type="time" class="ntime" data-nt="am_time" value="${esc(N.am_time)}" ${N.am_on ? "" : "disabled"}>
      ${sw("pm_on", "☾ 저녁 회고", "아직 회고를 안 했으면 알려 줘요")}<input type="time" class="ntime" data-nt="pm_time" value="${esc(N.pm_time)}" ${N.pm_on ? "" : "disabled"}>
      ${sw("blk_on", "⏰ 블럭 시작", "블럭 '시간' 칸에 적은 시작 시각 기준 (예: 09:00-11:00)")}<select class="ntime" data-nt="blk_lead" ${N.blk_on ? "" : "disabled"}>${[0, 5, 10, 15, 30].map(v => `<option value="${v}"${Number(N.blk_lead) === v ? " selected" : ""}>${v ? v + "분 전" : "시작할 때"}</option>`).join("")}</select>
      ${sw("pomo_on", "🍅 뽀모도로 끝", "앱을 닫아 둬도 집중 시간이 끝나면 알려 줘요")}<span></span>
    </div>` : ""}
    <div class="row"><span></span><button class="btn primary" data-act="close">닫기</button></div>`;
}
async function openNotify(){ S.modal = "notify"; openModal(notifyHtml()); await loadNotify().catch(() => {}); if (S.modal === "notify") openModal(notifyHtml()); }

if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => {
  if (e.data && e.data.type === "open") { const h = new URL(e.data.url, location.href).hash; if (h) { if (location.hash === h) route(); else location.hash = h; } }
});
// ---------- AI 주간 회고 ----------
// 한 주의 블럭·회고·집중 시간을 AI에게 보내 패턴과 다음 주 제안을 받아요. 결과는 planner_week_reviews에 저장해요.
S.reviews = {};     // 월요일 → { ai, note }
S.revBusy = null;
async function loadReview(mon){
  if (S.local || !sb || !S.user || mon in S.reviews) return;
  S.reviews[mon] = null;
  const { data } = await sb.from("planner_week_reviews").select("ai,note,updated_at").eq("week", mon).maybeSingle();
  S.reviews[mon] = data || null;
}
function weekPayload(mon){
  const w = weekStat(mon), per = focusWeek(mon);
  const slotRate = k => { let d = 0, p = 0; for (let i = 0; i < 7; i++) (S.blocks[addD(mon, i)] || []).forEach(b => { if (b && b.keyword.trim() && Math.floor(b.slot / 2) === k && b.status !== "moved") { p++; if (b.status === "done") d++; } }); return `완료 ${d}/${p}`; };
  const days = Array.from({ length: 7 }, (_, i) => addD(mon, i)).map(d => {
    const dd = S.days[d] || {};
    return { d, wd: WD[pd(d).getDay()], mood: dd.mood || null, planned: !!dd.planned_at, reviewed: !!dd.reviewed_at, focus: dd.focus || "", review: dd.review || "",
      blocks: (S.blocks[d] || []).filter(b => b && b.keyword.trim()).map(b => ({ slot: b.slot, keyword: subjOf(b) ? `[${subjOf(b).name}] ${b.keyword}` : b.keyword, tag: b.tag, status: b.status, plan: planMin(b), actual: Math.round(actualSec(b) / 60), check: b.check_note, act: b.act_note })) };
  });
  const goals = weekGoals(mon).map(g => { const u = goalUse(g, mon); return { title: g.title, target: g.target || 0, used: u.used, done: u.done }; });
  const subjects = S.subjects.filter(x => x.active !== false).map(x => { const D = ddayInfo(x); return { name: x.name, weeklyTargetMin: x.weekly_goal_min || 0, weekMin: Math.round(subjMin(x.id, mon, addD(mon, 6))), exam: x.exam_date ? `${x.exam_name || x.name} ${x.exam_date} (D-${D.left})` : null, progress: x.total_units ? `${x.done_units}/${x.total_units}${x.unit_label}` : null }; });
  if (subjects.length) goals.push(...subjects.map(x => ({ title: `과목 ${x.name}${x.exam ? ` · 시험 ${x.exam}` : ""}${x.progress ? ` · 진도 ${x.progress}` : ""}`, target: Math.round(x.weeklyTargetMin / 60), used: Math.round(x.weekMin / 60), done: Math.round(x.weekMin / 60) })));
  return { mode: "planner_week", week: mon, days, goals,
    recall: recallWeek(mon),
    wrongs: wrongWeek(mon),
    focus: (() => { const F = focRange(mon, addD(mon, 6)); return F.n ? { byLength: focByLen(mon, addD(mon, 6)).filter(x => x.n).map(x => `${x.t} ${x.avg.toFixed(1)}(${x.n}세션)`), avg: +F.avg.toFixed(1), am: F.per[0] && +F.per[0].toFixed(1), pm: F.per[1] && +F.per[1].toFixed(1), ev: F.per[2] && +F.per[2].toFixed(1), rated: F.n, subjects: [...F.subj].map(([id, v]) => `${(S.subjects.find(x => x.id === id) || {}).name || "?"} ${v.toFixed(1)}`) } : null; })(),
    net: (() => { const n = netWeek(mon); return { netMin: Math.round(n.net / 60), seatMin: Math.round(n.seat / 60), netRate: n.seat ? Math.round(n.net / n.seat * 100) : null, distractions: n.n, distractMin: Math.round(n.dsec / 60), reasons: n.top.map(([k, v]) => `${DIST[k] || k} ${v.n}회 ${Math.round(v.s / 60)}분`) }; })(),
    stats: { done: w.done, planned: w.planned, core: w.core, coreDone: w.coreDone, moved: w.moved,
      focusMin: Math.round(per.reduce((t, x) => t + x.act, 0) / 60), planMin: Math.round(per.reduce((t, x) => t + x.plan, 0) / 60), am: slotRate(0), pm: slotRate(1), ev: slotRate(2) } };
}
async function askWeek(mon){
  if (S.local || !sb) { toast("AI 주간 회고는 로그인하면 쓸 수 있어요"); return; }
  if (!weekStat(mon).planned) { toast("이번 주에 적힌 블럭이 없어요"); return; }
  S.revBusy = mon; paintReview(mon);
  try {
    const r = await fetch(CFG.supabaseUrl + "/functions/v1/ai", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await token(), apikey: CFG.supabaseAnonKey }, body: JSON.stringify(weekPayload(mon)) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "AI가 응답하지 않았어요");
    const note = (S.reviews[mon] && S.reviews[mon].note) || "";
    S.reviews[mon] = { ai: { ...j.result, at: new Date().toISOString() }, note };
    const { error } = await sb.from("planner_week_reviews").upsert({ user_id: S.user.id, week: mon, ai: S.reviews[mon].ai, note, updated_at: new Date().toISOString() }, { onConflict: "user_id,week" });
    if (error) toast("회고를 저장하지 못했어요: " + error.message);
  } catch (e) { toast("주간 회고를 만들지 못했어요: " + e.message); }
  S.revBusy = null; paintReview(mon);
}
const wkLabel = mon => `${pd(mon).getMonth() + 1}/${pd(mon).getDate()}–${pd(addD(mon, 6)).getMonth() + 1}/${pd(addD(mon, 6)).getDate()}`;
function reviewCardHtml(mon){
  const R = S.reviews[mon], a = R && R.ai && R.ai.headline ? R.ai : null, busy = S.revBusy === mon;
  if (S.local || !S.user) return `<section class="card wrev"><h3>✦ AI 주간 회고</h3><p class="note">로그인하면 한 주를 AI가 돌아보고 다음 주를 제안해 줘요.</p></section>`;
  return `<section class="card wrev" id="wrev"><h3>✦ AI 주간 회고 <small>${wkLabel(mon)}</small></h3>
    ${busy ? `<div class="wrev-busy"><span class="spin"></span>한 주를 돌아보는 중… (20초쯤)</div>`
      : a ? `<button class="wrev-sum" data-act="rev-open" data-mon="${mon}"><b>“${esc(a.headline)}”</b><span>${esc(a.summary)}</span><em>자세히 보기 ›</em></button>`
      : `<p class="note">블럭·회고·집중 시간을 보고 잘한 점, 반복되는 패턴, 다음 주 코어 블럭을 제안해 줘요.</p>`}
    ${busy ? "" : `<div class="row"><span></span><button class="btn ${a ? "" : "ai"}" data-act="rev-ask" data-mon="${mon}">${a ? "다시 만들기" : "✦ 이번 주 회고 받기"}</button></div>`}
  </section>`;
}
function weekRevHtml(mon){
  const R = S.reviews[mon] || {}, a = R.ai || {}, nx = a.next || {}, nmon = addD(mon, 7);
  const have = new Set(weekGoals(nmon).map(g => g.title.trim()));
  const li = arr => (arr || []).map(x => `<li>${esc(x)}</li>`).join("");
  return `<div class="rv">
    <small class="rv-wk">${wkLabel(mon)} 주 · AI 주간 회고</small>
    <h2>“${esc(a.headline)}”</h2>
    <p class="rv-sum">${esc(a.summary)}</p>
    ${(a.wins || []).length ? `<h4>👏 잘한 점</h4><ul class="rv-l good">${li(a.wins)}</ul>` : ""}
    ${(a.patterns || []).length ? `<h4>🔍 발견한 패턴</h4><div class="rv-p">${a.patterns.map(p => `<div><b>${esc(p.title)}</b><span>${esc(p.detail)}</span></div>`).join("")}</div>` : ""}
    ${(a.struggles || []).length ? `<h4>🌧 아쉬운 점</h4><ul class="rv-l bad">${li(a.struggles)}</ul>` : ""}
    ${(a.goals || []).length ? `<h4>◆ 주간 목표</h4>${a.goals.map(g => `<p class="rv-g"><b>${esc(g.title)}</b> ${esc(g.comment)}</p>`).join("")}` : ""}
    <h4>➜ 다음 주 (${wkLabel(nmon)})</h4>
    ${(nx.keywords || []).length ? `<div class="rv-kw">${nx.keywords.map(k => have.has(k.trim()) ? `<span class="chip on">✓ ${esc(k)}</span>` : `<button class="chip" data-rvgoal="${esc(k)}" data-mon="${nmon}">+ ${esc(k)}</button>`).join("")}<small class="note">눌러서 다음 주 목표로 추가</small></div>` : ""}
    ${(nx.core || []).length ? `<ul class="rv-l core">${li(nx.core)}</ul>` : ""}
    ${(nx.tips || []).length ? `<ul class="rv-l tips">${li(nx.tips)}</ul>` : ""}
    ${a.question ? `<blockquote class="rv-q">💭 ${esc(a.question)}</blockquote>` : ""}
    <label class="rv-note"><span>나의 다짐</span><textarea data-rvnote="${mon}" rows="2" placeholder="다음 주에 바꿀 한 가지를 적어 보세요">${esc(R.note || "")}</textarea></label>
    <div class="row"><small class="note">${a.at ? `${new Date(a.at).getMonth() + 1}/${new Date(a.at).getDate()} 만듦 · AI 분석이라 틀릴 수 있어요` : ""}</small><button class="btn primary" data-act="close">닫기</button></div>
  </div>`;
}
function paintReview(mon){
  const c = $("#wrev"); if (c) c.outerHTML = reviewCardHtml(mon);
  if (S.modal === "review" && !S.revBusy) openModal(weekRevHtml(mon));
  if (!S.revBusy && S.reviews[mon] && S.reviews[mon].ai && S.revOpenAfter === mon) { S.revOpenAfter = null; S.modal = "review"; openModal(weekRevHtml(mon)); $(".mbox").classList.add("wz"); }
}
let rvT;
function saveRevNote(mon, v){
  if (!S.reviews[mon]) S.reviews[mon] = { ai: {}, note: "" };
  S.reviews[mon].note = v; clearTimeout(rvT);
  rvT = setTimeout(() => sb.from("planner_week_reviews").upsert({ user_id: S.user.id, week: mon, ai: S.reviews[mon].ai || {}, note: v, updated_at: new Date().toISOString() }, { onConflict: "user_id,week" }).then(({ error }) => error && toast("저장하지 못했어요")), 700);
}

// ---------- 과목 · 시험 D-day ----------
// 블럭에 과목을 붙이면 타이머 시간이 과목별로 모여요. 시험 날짜와 범위를 넣으면 하루에 필요한 양을 거꾸로 계산해요.
const SJ_COLORS = ["#5b7cfa", "#e0645c", "#2fa77a", "#d99a1e", "#9b6bd6", "#1f9bb8", "#d4588f", "#7a8a3c"];
async function loadSubjects(){
  if (S.local) { S.subjects = Object.values(LOCAL.db().subjects || {}); return; }
  const { data, error } = await sb.from("planner_subjects").select("*").order("sort").order("created_at");
  if (error) return;
  const ids = new Set(data.map(r => r.id));
  S.subjects = S.subjects.filter(r => ids.has(r.id) || OB[kOf("planner_subjects", r)]);
  data.forEach(r => ingestServer("planner_subjects", r));
}
const subjOf = b => b && b.subject_id ? S.subjects.find(x => x.id === b.subject_id) || null : null;
function subjOpts(b){
  const list = S.subjects.filter(x => x.active !== false || (b && b.subject_id === x.id));
  return `<option value="">과목 없음</option>${list.map(x => `<option value="${x.id}"${b && b.subject_id === x.id ? " selected" : ""}>● ${esc(x.name || "이름 없음")}</option>`).join("")}`;
}
function addSubject(fields){
  const x = { id: uuid(), user_id: S.user ? S.user.id : null, name: "", color: SJ_COLORS[S.subjects.length % SJ_COLORS.length], weekly_goal_min: 0, exam_name: "", exam_date: null, total_units: 0, unit_label: "쪽", done_units: 0, review_days: 3, active: true, sort: S.subjects.length, created_at: new Date().toISOString(), ...fields };
  S.subjects.push(x); queue("planner_subjects", x); return x;
}
async function delSubject(id){
  S.subjects = S.subjects.filter(r => r.id !== id);
  for (const a of Object.values(S.blocks)) for (const b of a) if (b && b.subject_id === id) b.subject_id = null;   // 서버는 on delete set null
  if (S.local) { LOCAL.del("planner_subjects", id); for (const a of Object.values(S.blocks)) for (const b of a) if (b && b.units && !b.subject_id) queue("planner_blocks", b); return; }
  delete OB[`planner_subjects|${id}`]; delete BASE[`planner_subjects|${id}`]; saveOB();
  const { error } = await sb.from("planner_subjects").delete().eq("id", id);
  if (error) toast("삭제하지 못했어요: " + error.message);
}
// 블럭 진도를 과목 누적 진도로 옮기기
function moveUnits(fromId, toId, n){
  if (!n) return;
  const f = fromId && S.subjects.find(x => x.id === fromId), t = toId && S.subjects.find(x => x.id === toId);
  if (f) { f.done_units = Math.max(0, (Number(f.done_units) || 0) - n); queue("planner_subjects", f); }
  if (t) { t.done_units = Math.max(0, (Number(t.done_units) || 0) + n); queue("planner_subjects", t); }
}
// 기간 안 과목 공부 시간(분)
function subjMin(id, from, to){
  let m = 0;
  for (let d = from; d <= to; d = addD(d, 1)) (S.blocks[d] || []).forEach(b => { if (b && b.subject_id === id) m += actualSec(b) / 60; });
  return m;
}
function subjUnits(id, from, to){
  let n = 0;
  for (let d = from; d <= to; d = addD(d, 1)) (S.blocks[d] || []).forEach(b => { if (b && b.subject_id === id) n += Number(b.units) || 0; });
  return n;
}
const dayDiff = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
// D-day 계산: 남은 양 ÷ (남은 날 − 복습일) = 하루 필요량, 최근 7일 속도로 예상 완주일
function ddayInfo(x){
  const td = today(), left = x.exam_date ? dayDiff(td, x.exam_date) : null;
  const total = Number(x.total_units) || 0, done = Math.min(total, Number(x.done_units) || 0), remain = Math.max(0, total - done);
  const rv = Math.max(0, Number(x.review_days) || 0);
  const study = left == null ? null : Math.max(1, left - rv > 0 ? left - rv : left);   // 진도 나갈 날 (오늘 포함)
  const pace = subjUnits(x.id, addD(td, -6), td) / 7;                                    // 최근 7일 하루 평균
  const todayU = subjUnits(x.id, td, td);
  const need = total && left != null && left >= 0 ? Math.ceil(Math.min(total - done + todayU, total) / Math.max(1, study)) : null;   // 오늘 아침 기준 남은 양으로
  const finish = remain && pace > 0 ? addD(td, Math.ceil(remain / pace)) : null;
  const target = x.exam_date ? addD(x.exam_date, -rv) : null;
  let st = null;
  if (total && x.exam_date) {
    if (!remain) st = ["done", "범위 완주 🎉"];
    else if (left < 0) st = ["past", "시험 끝"];
    else if (!pace) st = ["none", "속도 기록 없음"];
    else if (finish <= addD(target, -2)) st = ["ok", "여유"];
    else if (finish <= target) st = ["fit", "딱 맞음"];
    else if (finish <= x.exam_date) st = ["tight", "빠듯 · 복습일 줄어요"];
    else st = ["risk", "위험 · 속도 올려야 해요"];
  }
  return { left, total, done, remain, need, pace, todayU, finish, target, st, pct: total ? done / total : 0 };
}
const ddTxt = n => n == null ? "" : n > 0 ? `D-${n}` : n === 0 ? "D-DAY" : `D+${-n}`;
const md = d => `${pd(d).getMonth() + 1}/${pd(d).getDate()}`;
function ddayHtml(){
  if (S.day !== today()) return "";
  const list = S.subjects.filter(x => x.active !== false && x.exam_date && dayDiff(today(), x.exam_date) >= -1).sort((a, b) => a.exam_date < b.exam_date ? -1 : 1);
  if (!list.length) return S.subjects.length ? "" : `<button class="dd-empty" data-act="subjects">📚 과목과 시험 날짜를 넣으면 D-day와 하루 분량을 계산해 줘요 ›</button>`;
  return `<div class="dd">${list.map(x => {
    const D = ddayInfo(x), u = esc(x.unit_label || "쪽");
    return `<button class="dd-c${D.st ? " st-" + D.st[0] : ""}" data-act="subjects" style="--g:${esc(x.color)}">
      <span class="dd-n">${ddTxt(D.left)}</span>
      <span class="dd-b"><b>${esc(x.exam_name || x.name)}</b>
        ${D.total ? `<span class="dd-bar"><i style="width:${(D.pct * 100).toFixed(1)}%"></i></span>
        <small>${D.remain ? `오늘 <b>${D.todayU}/${D.need}${u}</b> · ` : ""}진도 ${Math.round(D.pct * 100)}% (${D.done}/${D.total}${u})${D.finish ? ` · 예상 완주 ${md(D.finish)}` : ""}</small>` : `<small>${md(x.exam_date)} · 범위를 넣으면 하루 분량을 계산해요</small>`}
      </span>
      ${D.st ? `<em class="dd-st">${D.st[1]}</em>` : ""}
    </button>`;
  }).join("")}</div>`;
}
function paintDday(){ const el = $("#dday"); if (el) el.innerHTML = ddayHtml(); paintStrip(); }
function subjWeekHtml(mon){
  const list = S.subjects.filter(x => x.active !== false), sun = addD(mon, 6);
  if (!list.length) return "";
  const rows = list.map(x => ({ x, m: subjMin(x.id, mon, sun), g: Number(x.weekly_goal_min) || 0 }));
  const mx = Math.max(1, ...rows.map(r => Math.max(r.m, r.g)));
  return `<h4>과목별 공부 시간</h4>${rows.map(({ x, m, g }) => `<div class="alloc" style="--g:${esc(x.color)}"><span>● ${esc(x.name)}</span><span class="num">${fmtH(m) || "0m"}${g ? ` / ${fmtH(g)}` : ""}</span><span class="meter">${g ? `<i style="width:${g / mx * 100}%"></i>` : ""}<em style="width:${Math.min(100, m / mx * 100)}%"></em></span></div>`).join("")}`;
}
function subjMonthHtml(first){
  const list = S.subjects, ym = first.slice(0, 7), last = ds(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0));
  if (!list.length) return "";
  const rows = list.map(x => ({ x, m: subjMin(x.id, first, last), u: subjUnits(x.id, first, last) })).filter(r => r.m >= 1 || r.u).sort((a, b) => b.m - a.m);
  const mx = Math.max(1, ...rows.map(r => r.m));
  return `<section class="card"><h3>과목별 공부 시간</h3>${rows.length ? rows.map(({ x, m, u }) => `<div class="mk-r" style="--g:${esc(x.color)}"><span class="mk-n">● ${esc(x.name)}</span><span class="mk-b sj"><i style="width:${m / mx * 100}%"></i></span><small class="num">${fmtH(m) || "0m"}${u ? ` · ${u}${esc(x.unit_label || "쪽")}` : ""}</small></div>`).join("") : `<p class="note">블럭에 과목을 붙이고 타이머를 쓰면 여기에 모여요.</p>`}</section>`;
}
function subjectsHtml(){
  const td = today();
  return `<h2>📚 과목 · 시험</h2>
    <p class="note">블럭에 과목을 붙이면 공부 시간이 과목별로 쌓여요. 시험 날짜와 범위를 넣으면 <b>남은 양 ÷ (남은 날 − 복습일)</b>로 하루 분량을 계산하고, 최근 7일 속도로 완주일을 예상해요.</p>
    <div class="sj-list">${S.subjects.length ? S.subjects.map(x => { const D = ddayInfo(x), u = esc(x.unit_label || "쪽"); return `<div class="sj${x.active === false ? " off" : ""}" style="--g:${esc(x.color)}">
      <div class="sj-top">
        <input type="color" data-s="color" data-sid="${x.id}" value="${esc(x.color)}" aria-label="색">
        <input class="sj-name" data-s="name" data-sid="${x.id}" value="${esc(x.name)}" placeholder="과목 이름" maxlength="24">
        <button class="chip${x.active !== false ? " on" : ""}" data-sact="toggle" data-sid="${x.id}">${x.active !== false ? "켜짐" : "꺼짐"}</button>
        <button class="x" data-sact="del" data-sid="${x.id}" aria-label="삭제">×</button>
      </div>
      <div class="sj-g">
        <label><span>주간 목표</span><input type="number" inputmode="decimal" min="0" step="0.5" data-s="weekly_h" data-sid="${x.id}" value="${x.weekly_goal_min ? +(x.weekly_goal_min / 60).toFixed(1) : ""}" placeholder="0"><em>시간</em></label>
        <label><span>시험</span><input data-s="exam_name" data-sid="${x.id}" value="${esc(x.exam_name)}" placeholder="예: 중간고사" maxlength="30"></label>
        <label><span>시험일</span><input type="date" data-s="exam_date" data-sid="${x.id}" value="${x.exam_date || ""}" min="${addD(td, -30)}"></label>
        <label><span>범위</span><input type="number" inputmode="numeric" min="0" data-s="total_units" data-sid="${x.id}" value="${x.total_units || ""}" placeholder="총량"><input class="u" data-s="unit_label" data-sid="${x.id}" value="${esc(x.unit_label || "쪽")}" maxlength="6"></label>
        <label><span>한 양</span><input type="number" inputmode="numeric" min="0" data-s="done_units" data-sid="${x.id}" value="${x.done_units || ""}" placeholder="0"><em>${u}</em></label>
        <label><span>세션 길이</span><select data-s="plen" data-sid="${x.id}"><option value="">기본 (${plenTxt(LS.get("b6:plen", [25, 5]))})</option>${PLENS.map(p => `<option value="${p.join(",")}"${x.session_min === p[0] && (x.rest_min || 0) === p[1] ? " selected" : ""}>🍅 ${p[0]}분 집중 · ${p[1]}분 휴식</option>`).join("")}${x.session_min && !PLENS.some(p => p[0] === x.session_min && p[1] === x.rest_min) ? `<option selected value="${x.session_min},${x.rest_min}">🍅 ${x.session_min}·${x.rest_min}</option>` : ""}</select></label>
        <label><span>복습일</span><input type="number" inputmode="numeric" min="0" max="60" data-s="review_days" data-sid="${x.id}" value="${x.review_days ?? 3}"><em>일 남기기</em></label>
      </div>
      <p class="sj-sum" data-ssum="${x.id}">${sjSumTxt(x, D)}</p>
    </div>`; }).join("") : `<p class="note center">아직 없어요. 아래에서 과목을 추가해 보세요.</p>`}</div>
    <form class="addg" id="sj-add"><input placeholder="＋ 과목 이름 (예: 정보처리기사, 영어, 수학)" maxlength="24"><button class="btn">추가</button></form>
    <div class="row"><span></span><button class="btn primary" data-act="close">닫기</button></div>`;
}
function sjSumTxt(x, D){
  const u = esc(x.unit_label || "쪽"), wk = subjMin(x.id, monday(today()), addD(monday(today()), 6));
  const parts = [`이번 주 ${fmtH(wk) || "0m"}${x.weekly_goal_min ? ` / ${fmtH(x.weekly_goal_min)}` : ""}`];
  if (x.exam_date) parts.push(`${ddTxt(D.left)} (${md(x.exam_date)})`);
  if (D.total && D.need != null && D.remain) parts.push(`하루 ${D.need}${u} 필요 (복습 ${x.review_days || 0}일 빼고)`);
  if (D.total) parts.push(`진도 ${Math.round(D.pct * 100)}%`);
  if (D.pace) parts.push(`최근 하루 ${+D.pace.toFixed(1)}${u}`);
  if (D.finish) parts.push(`예상 완주 ${md(D.finish)}`);
  if (D.st) parts.push(`<b class="st-${D.st[0]}">${D.st[1]}</b>`);
  return parts.join(" · ");
}
function setSubj(x, k, v){
  if (k === "plen") { const [l, r] = String(v || "").split(",").map(Number); x.session_min = l || null; x.rest_min = l ? r || null : null; }
  else if (k === "weekly_h") { x.weekly_goal_min = Math.max(0, Math.round((parseFloat(v) || 0) * 60)); }
  else if (["total_units", "done_units", "review_days"].includes(k)) x[k] = Math.max(0, parseInt(v) || 0);
  else if (k === "exam_date") x[k] = v || null;
  else x[k] = v;
  queue("planner_subjects", x);
  const sm = document.querySelector(`[data-ssum="${x.id}"]`); if (sm) sm.innerHTML = sjSumTxt(x, ddayInfo(x));
  if (k === "color") { const c = sm && sm.closest(".sj"); if (c) c.style.setProperty("--g", v); }
  paintDday();
}

// ---------- 간격 반복 복습 ----------
// 공부한 내용을 잊어버릴 때쯤 다시 떠올려요(개인 맞춤 간격). 덮고 1분 동안 떠올린 뒤 기억남 / 흐릿 / 까먹음을 눌러요.
const RC_INT = [1, 3, 7, 14, 30, 60];
async function loadRecalls(){
  if (S.local) { S.recalls = Object.values(LOCAL.db().recalls || {}); return; }
  const since = new Date(Date.now() - 70 * 864e5).toISOString();
  const { data, error } = await sb.from("planner_recalls").select("*").or(`done.eq.false,updated_at.gte.${since}`).order("due");
  if (error) return;
  const ids = new Set(data.map(r => r.id));
  S.recalls = S.recalls.filter(r => ids.has(r.id) || OB[kOf("planner_recalls", r)]);
  data.forEach(r => ingestServer("planner_recalls", r));
}
function addRecall(fields){
  const src = fields.src_day || today();
  const r = { id: uuid(), user_id: S.user ? S.user.id : null, subject_id: null, block_id: null, title: "", note: "", src_day: src, stage: 0, due: addD(src, RC_INT[0]), done: false, history: [], created_at: new Date().toISOString(), ...fields };
  S.recalls.push(r); queue("planner_recalls", r); return r;
}
async function delRecall(id){
  S.recalls = S.recalls.filter(r => r.id !== id);
  if (S.local) { LOCAL.del("planner_recalls", id); return; }
  delete OB[`planner_recalls|${id}`]; delete BASE[`planner_recalls|${id}`]; saveOB();
  const { error } = await sb.from("planner_recalls").delete().eq("id", id);
  if (error) toast("삭제하지 못했어요: " + error.message);
}
// ---- 개인 맞춤 복습 간격 (FSRS 방식의 기억 모델) ----
// 항목마다 '기억 안정도(S, 일)'와 '난이도(D, 1~10)'를 복습 기록(history)으로 다시 계산해요 → 저장할 칸이 따로 필요 없어요.
// 다음 복습은 '기억할 확률이 90%로 떨어지는 날'. 거기에 내 실제 정답률로 보정(개인 계수)을 곱해요.
const FW = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
const RC_G = { again: 1, hard: 2, good: 3 }, RC_MAX = 365, RC_GRAD = 120;
const clampD = d => Math.min(10, Math.max(1, d));
const fsrsR = (t, S) => Math.pow(1 + 19 / 81 * t / S, -0.5);
function fsrsStep(st, g, t){
  if (!st) return { S: FW[g - 1], D: clampD(FW[4] - (g - 3) * FW[5]) };
  const R = fsrsR(Math.max(0, t), st.S);
  const D = clampD(FW[7] * (FW[4]) + (1 - FW[7]) * (st.D - FW[6] * (g - 3)));
  const S = g === 1
    ? Math.min(st.S, FW[11] * Math.pow(st.D, -FW[12]) * (Math.pow(st.S + 1, FW[13]) - 1) * Math.exp(FW[14] * (1 - R)))
    : st.S * (1 + Math.exp(FW[8]) * (11 - st.D) * Math.pow(st.S, -FW[9]) * (Math.exp(FW[10] * (1 - R)) - 1) * (g === 2 ? FW[15] : 1));
  return { S: Math.max(0.1, S), D };
}
function srsState(hist){
  let st = null, prev = null;
  (hist || []).forEach(h => { const g = RC_G[h.r] || 3; st = fsrsStep(st, g, prev ? dayDiff(prev, h.d) : 0); prev = h.d; });
  return st;
}
// 내 기억 패턴: 두 번째 복습부터 '기억남' 비율이 90%보다 높으면 간격을 늘리고, 낮으면 줄여요 (과목별 15회 이상이면 과목 기준)
function srsFactor(subject_id){
  const pick = rs => { let n = 0, ok = 0; rs.forEach(r => (r.history || []).forEach((h, i) => { if (i) { n++; if (h.r === "good") ok++; } })); return { n, p: n ? ok / n : 0 }; };
  let m = subject_id ? pick(S.recalls.filter(r => r.subject_id === subject_id)) : { n: 0 };
  if (m.n < 15) m = pick(S.recalls);
  if (m.n < 15) return { f: 1, n: m.n, p: m.p };
  return { f: Math.min(1.6, Math.max(0.6, 1 + (m.p - 0.9) * 4)), n: m.n, p: m.p };
}
function srsNext(r, k, td = today()){
  const before = srsState(r.history), last = (r.history || []).slice(-1)[0];
  const t = last ? dayDiff(last.d, td) : Math.max(0, dayDiff(r.src_day || td, td));
  const st = fsrsStep(before, RC_G[k], t);
  const ivl = k === "again" ? 1 : Math.min(RC_MAX, Math.max(1, Math.round(st.S * srsFactor(r.subject_id).f)));
  return { st, ivl };
}
const ivlTxt = n => n < 30 ? `${n}일` : n < 365 ? `${Math.round(n / 30)}달` : "1년";
function rateRecall(r, k){
  const td = today(), { st, ivl } = srsNext(r, k, td);
  r.history = [...(r.history || []), { d: td, r: k, s: r.stage }];
  if (k === "good") r.stage++; else if (k === "again") r.stage = 0;
  r.due = addD(td, ivl);
  r.done = k === "good" && ivl >= RC_GRAD;
  queue("planner_recalls", r);
  if (r.done) toast(`🎓 '${r.title}' 졸업! 이제 ${ivlTxt(ivl)} 넘게 기억할 거예요`);
}
const recallMem = r => { const st = srsState(r.history), last = (r.history || []).slice(-1)[0]; return st && last ? fsrsR(dayDiff(last.d, today()), st.S) : null; };
function undoRate(r){
  const h = [...(r.history || [])], last = h.pop(); if (!last || last.d !== today()) return;
  r.history = h; r.stage = last.s ?? r.stage; r.done = false; r.due = today(); queue("planner_recalls", r);
}
const recallOf = b => b && S.recalls.find(r => r.block_id === b.id);
function recallBtn(b, i){
  const r = recallOf(b);
  return `<button class="rcb${r ? " on" : ""}" data-act="recall" data-i="${i}" title="${r ? `복습 중 · 다음 ${r.done ? "없음(완료)" : md(r.due)}` : "내일부터 잊을 때쯤 다시 보여주는 복습에 넣기"}">🔁${r ? (r.done ? " 완료" : ` ${md(r.due)}`) : " 복습"}</button>`;
}
function recallItem(r, mode){
  const sj = r.subject_id && S.subjects.find(x => x.id === r.subject_id), td = today();
  const late = mode === "due" ? dayDiff(r.due, td) : 0, ago = dayDiff(r.src_day, td);
  const last = (r.history || []).slice(-1)[0];
  return `<div class="rc${mode === "done" ? " ok" : ""}" style="--g:${sj ? esc(sj.color) : "var(--acc)"}">
    <div class="rc-t"><b>${esc(r.title)}</b>
      <small>${sj ? `<i class="sjdot"></i>${esc(sj.name)} · ` : ""}${r.stage + (mode === "done" && last && last.r === "good" ? 0 : 1)}회차 · ${ago > 0 ? `${ago}일 전 공부` : "오늘 공부"}${late > 0 ? ` · <em>${late}일 밀림</em>` : ""}${mode === "due" && recallMem(r) != null ? ` · 지금 기억 확률 ${Math.round(recallMem(r) * 100)}%` : ""}</small>
      ${r.note ? `<span class="rc-n">${esc(r.note)}</span>` : ""}</div>
    ${mode === "due" ? `<span class="rc-btn">${[["good", "기억남"], ["hard", "흐릿"], ["again", "까먹음"]].map(([k, t]) => `<button class="${k}" data-rc="${k}" data-id="${r.id}">${t}<small>${ivlTxt(srsNext(r, k).ivl)}</small></button>`).join("")}</span>`
      : mode === "done" ? `<span class="rc-res">${{ good: "✓ 기억남", hard: "△ 흐릿", again: "✗ 다시" }[last && last.r] || ""}${r.done ? " · 졸업 🎓" : ` → ${md(r.due)}`}<button class="lnk" data-rc="undo" data-id="${r.id}">되돌리기</button></span>`
      : `<span class="rc-res">${md(r.due)}</span>`}
    <button class="x" data-rc="del" data-id="${r.id}" aria-label="삭제">×</button>
  </div>`;
}
function recallHtml(){
  const td = today(), isT = S.day === td;
  const act = S.recalls.filter(r => !r.done || (r.history || []).some(h => h.d === S.day));
  if (!isT) {
    const plan = act.filter(r => !r.done && r.due === S.day);
    return plan.length ? `<section class="card rcard"><h3>🔁 이 날 복습 예정 <small>${plan.length}개</small></h3>${plan.map(r => recallItem(r, "plan")).join("")}</section>` : "";
  }
  const due = act.filter(r => !r.done && r.due <= td && !(r.history || []).some(h => h.d === td)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : a.stage - b.stage);
  const doneT = act.filter(r => (r.history || []).some(h => h.d === td));
  const soon = S.recalls.filter(r => !r.done && r.due > td), tmr = soon.filter(r => r.due === addD(td, 1)).length, wk = soon.filter(r => r.due <= addD(td, 7)).length;
  const total = due.length + doneT.length;
  return `<section class="card rcard${due.length ? " has" : ""}">
    <h3>🔁 오늘 복습 ${total ? `<small>${doneT.length}/${total}</small>` : ""}${total ? `<span class="rc-bar"><i style="width:${doneT.length / total * 100}%"></i></span>` : ""}</h3>
    ${due.length ? `<p class="note">공책을 덮고 <b>1분 동안 떠올려 본 뒤</b> 눌러요. 버튼 아래 숫자가 다음 복습까지의 간격이에요 — 잘 기억할수록, 어려운 것일수록 내게 맞춰 달라져요.</p>${due.map(r => recallItem(r, "due")).join("")}`
      : total ? `<p class="rc-clear">오늘 복습 끝! 👏</p>` : `<p class="note">오늘 복습할 게 없어요. 블럭의 <b>🔁 복습</b>을 누르거나 아래에 적으면 잊어버릴 때쯤 다시 보여드려요.</p>`}
    ${doneT.length ? `<details class="rc-done"><summary>오늘 끝낸 복습 ${doneT.length}개</summary>${doneT.map(r => recallItem(r, "done")).join("")}</details>` : ""}
    <form class="addg" id="rc-add"><input placeholder="＋ 복습할 내용 (예: 3장 정규화, 영단어 Day 5)" maxlength="60">${S.subjects.length ? `<select id="rc-sj"><option value="">과목 없음</option>${S.subjects.filter(x => x.active !== false).map(x => `<option value="${x.id}">● ${esc(x.name)}</option>`).join("")}</select>` : ""}<button class="btn">추가</button></form>
    ${wrongDueHtml()}
    ${soon.length ? `<small class="note rc-soon">내일 ${tmr}개 · 7일 안 ${wk}개 · 대기 ${soon.length}개${(() => { const F = srsFactor(); return F.n >= 15 ? ` · 내 기억 패턴: 정답률 ${Math.round(F.p * 100)}% → 간격 ×${F.f.toFixed(2)}` : ` · 복습 ${15 - F.n}번 더 하면 간격이 내게 맞춰져요`; })()}</small>` : ""}
  </section>`;
}
function paintRecall(){
  paintStrip();
  const el = $("#recall"); if (!el) return;
  if (el.contains(document.activeElement) && document.activeElement.matches("input,select")) return;
  const open = el.querySelector("details[open]");
  el.innerHTML = recallHtml();
  if (open) { const d = el.querySelector("details"); if (d) d.open = true; }
}
function recallWeek(mon){
  const sun = addD(mon, 6); let n = 0, good = 0, hard = 0, again = 0;
  S.recalls.forEach(r => (r.history || []).forEach(h => { if (h.d >= mon && h.d <= sun) { n++; if (h.r === "good") good++; else if (h.r === "hard") hard++; else again++; } }));
  const added = S.recalls.filter(r => r.src_day >= mon && r.src_day <= sun).length;
  return { reviews: n, good, hard, again, added, waiting: S.recalls.filter(r => !r.done).length };
}
function recallWeekHtml(mon){
  const w = recallWeek(mon);
  if (!w.reviews && !w.added) return "";
  return `<h4>🔁 간격 복습</h4><div class="kpis rcw"><div><b>${w.reviews}회</b><small>복습함 · 새로 ${w.added}개</small></div><div><b>${pctTxt(w.good, w.reviews)}</b><small>기억남 ${w.good} · 흐릿 ${w.hard} · 까먹음 ${w.again}</small></div></div>`;
}

// ---------- 순공 시간 · 딴짓 기록 ----------
// 순공 = 타이머 시간 − 딴짓 시간. 앉은 시간 = 그날 첫 타이머 시작부터 마지막 끝까지(쉬는 시간 포함).
const DIST = { phone: "📱 폰", sns: "💬 SNS·메신저", mind: "💭 잡생각", sleepy: "😴 졸음", talk: "🗣 대화", break: "🍪 간식·화장실", etc: "🌀 기타" };
function startDist(b, k){
  const o = openSess(b); if (!o) { toast("타이머가 돌 때 기록할 수 있어요"); return; }
  if (openDist(b)) return;
  b.distractions = [...dists(b), { s: nowIsoT(), e: null, k }];
  queue("planner_blocks", b); S.distPick = false; timerChanged();
}
function stopDist(b){
  const x = openDist(b); if (!x) return;
  endDist(b); queue("planner_blocks", b);
  const sec = secOf(x);
  toast(sec < 15 ? `${DIST[x.k] || "딴짓"} 1회 기록 · 다시 집중!` : `${DIST[x.k] || "딴짓"} ${fmtDur(Math.max(60, sec))} · 순공에서 뺐어요`);
  timerChanged();
}
function distBoxHtml(b){
  const x = openDist(b);
  if (x) return `<div class="dbox on"><b>📵 ${DIST[x.k] || "딴짓"} 중</b><span class="num" data-dtick="${b.id}">${fmtClock(secOf(x))}</span><button class="btn primary" data-dist="end" data-id="${b.id}">돌아왔어요</button></div>`;
  if (!S.distPick) return `<div class="dbox"><button class="chip" data-dist="pick" data-id="${b.id}">📵 딴짓했어요</button><small class="note">딴 데로 샜으면 눌러요 — 돌아올 때까지 순공에서 빠져요</small></div>`;
  return `<div class="dbox pick"><small>무엇 때문이었나요?</small><div class="dchips">${Object.entries(DIST).map(([k, t]) => `<button class="chip" data-dist="${k}" data-id="${b.id}">${t}</button>`).join("")}<button class="chip ghost" data-dist="cancel">취소</button></div></div>`;
}
function netDay(d){
  let net = 0, gross = 0, dsec = 0, first = null, last = null; const ds_ = [], why = {};
  (S.blocks[d] || []).forEach(b => {
    if (!b) return;
    net += actualSec(b); gross += grossSec(b); dsec += distSec(b);
    sess(b).forEach(x => { const s0 = Date.parse(x.s), e0 = x.e ? Date.parse(x.e) : Date.now(); if (first == null || s0 < first) first = s0; if (last == null || e0 > last) last = e0; });
    dists(b).forEach(x => { ds_.push({ ...x, kw: b.keyword }); const w = why[x.k] || (why[x.k] = { n: 0, s: 0 }); w.n++; w.s += secOf(x); });
  });
  const seat = first == null ? 0 : Math.max(gross, (last - first) / 1000);
  return { net, gross, dsec, seat, n: ds_.length, list: ds_.sort((a, b) => a.s < b.s ? -1 : 1), why, first, last };
}
const fmtSec = s => s < 60 ? `${Math.round(s)}초` : fmtDur(s);
const hhmm = t => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function netDayHtml(){
  const N = netDay(S.day);
  if (!N.gross) return "";
  const rate = N.seat ? N.net / N.seat : 0, top = Object.entries(N.why).sort((a, b) => b[1].s - a[1].s || b[1].n - a[1].n);
  return `<section class="card netc">
    <h3>⏱ ${S.day === today() ? "오늘" : "이 날"} 순공</h3>
    <div class="net-k">
      <div><b class="num">${fmtH(N.net / 60) || "0m"}</b><small>순공 시간</small></div>
      <div><b class="num">${fmtH(N.seat / 60) || "0m"}</b><small>앉은 시간 ${hhmm(N.first)}–${hhmm(N.last)}</small></div>
      <div><b class="num">${Math.round(rate * 100)}%</b><small>순공률</small></div>
      <div><b class="num">${N.n}회</b><small>딴짓 ${fmtH(N.dsec / 60) || "0m"}</small></div>
    </div>
    <div class="net-bar" title="순공 · 딴짓 · 쉬는 시간"><i style="width:${(N.net / Math.max(1, N.seat) * 100).toFixed(1)}%"></i><em style="width:${(N.dsec / Math.max(1, N.seat) * 100).toFixed(1)}%"></em></div>
    <small class="net-lg"><i></i>순공 <em></em>딴짓 <u></u>쉬는 시간·자리 비움</small>
    ${top.length ? `<div class="dwhy">${top.map(([k, v]) => `<span class="chip">${DIST[k] || k} ${v.n}회${v.s >= 60 ? ` · ${fmtH(v.s / 60)}` : ""}</span>`).join("")}</div>` : ""}
    ${focDayHtml(S.day)}
    ${N.list.length ? `<details class="dlog"><summary>딴짓 기록 ${N.list.length}개</summary>${N.list.map(x => `<div><span class="num">${hhmm(x.s)}</span><b>${DIST[x.k] || x.k}</b><span>${x.e ? fmtSec(secOf(x)) : "진행 중"}</span><small>${esc(x.kw)}</small></div>`).join("")}</details>` : ""}
  </section>`;
}
function paintNet(){ paintStrip(); const el = $("#netday"); if (!el) return; const open = el.querySelector("details[open]"); el.innerHTML = netDayHtml(); if (open) { const d = el.querySelector("details"); if (d) d.open = true; } }
function netWeek(mon){
  let net = 0, seat = 0, dsec = 0, n = 0; const why = {};
  for (let i = 0; i < 7; i++) { const N = netDay(addD(mon, i)); net += N.net; seat += N.seat; dsec += N.dsec; n += N.n; for (const [k, v] of Object.entries(N.why)) { const w = why[k] || (why[k] = { n: 0, s: 0 }); w.n += v.n; w.s += v.s; } }
  return { net, seat, dsec, n, top: Object.entries(why).sort((a, b) => b[1].s - a[1].s || b[1].n - a[1].n).slice(0, 3) };
}
function netWeekHtml(mon){
  const W = netWeek(mon);
  if (!W.seat) return "";
  return `<h4>⏱ 순공</h4><div class="kpis rcw"><div><b>${fmtH(W.net / 60) || "0m"}</b><small>순공 · 앉은 ${fmtH(W.seat / 60)}</small></div><div><b>${Math.round(W.net / W.seat * 100)}%</b><small>순공률</small></div><div><b>${W.n}회</b><small>딴짓 ${fmtH(W.dsec / 60) || "0m"}</small></div></div>
    ${focWeekHtml(mon)}
    ${W.top.length ? `<p class="note">자주 새는 곳: ${W.top.map(([k, v]) => `${DIST[k] || k} ${v.n}회`).join(" · ")}</p>` : ""}`;
}

// ---------- 집중 자가평가 ----------
// 타이머가 끝날 때(3분 이상) 방금 집중이 어땠는지 1~5로 남겨요. 세션 기록(sessions[].f)에 저장돼요.
const FOC = [["😵", "엉망"], ["😕", "산만"], ["😐", "보통"], ["🙂", "좋음"], ["🔥", "몰입"]];
const focEmoji = v => FOC[Math.max(0, Math.min(4, Math.round(v) - 1))][0];
const focTxt = v => v ? ` · ${focEmoji(v)} ${v.toFixed(1)}` : "";
function askRate(b, o){
  if (!o || o.f || secOf(o) < 180) return;
  S.rate = { id: b.id, s: o.s }; setTimeout(paintRate, 0);
}
function rateHtml(){
  const r = S.rate; if (!r) return "";
  const b = findById(r.id), o = b && sess(b).find(x => x.s === r.s); if (!o || !o.e) return "";
  return `<div class="rate"><div class="rate-h"><b>방금 ${fmtDur(secOf(o))} 집중은 어땠나요?</b><small>${esc(b.keyword)}</small><button class="ib" data-rate="skip" aria-label="건너뛰기">×</button></div>
    <div class="rate-b">${FOC.map(([e, t], i) => `<button data-rate="${i + 1}" data-id="${b.id}" data-s="${esc(o.s)}"><span>${e}</span><small>${t}</small></button>`).join("")}</div></div>`;
}
function paintRate(){
  let el = $("#rate"); if (!el) { el = document.createElement("div"); el.id = "rate"; document.body.appendChild(el); }
  el.innerHTML = rateHtml();
}
function setRate(id, s0, n){
  const b = findById(id), o = b && sess(b).find(x => x.s === s0); if (!o) return;
  o.f = o.f === n ? undefined : n; queue("planner_blocks", b);
  if (S.rate && S.rate.s === s0) S.rate = null;
  paintRate(); paintNet(); if (S.view === "day") paintBlocks();
}
// 평가한 세션만 시간 가중 평균
function focOf(blocks){
  let w = 0, t = 0, n = 0;
  blocks.forEach(b => sess(b).forEach(x => { if (x.f && x.e) { const sec = Math.max(60, secOf(x)); w += sec; t += sec * x.f; n++; } }));
  return { avg: w ? t / w : 0, n };
}
function focRange(from, to){
  const per = [[], [], []], bySj = new Map(), all = [];
  for (let d = from; d <= to; d = addD(d, 1)) (S.blocks[d] || []).forEach(b => { if (!b) return; all.push(b); per[Math.floor(b.slot / 2)].push(b); if (b.subject_id) { if (!bySj.has(b.subject_id)) bySj.set(b.subject_id, []); bySj.get(b.subject_id).push(b); } });
  const A = focOf(all), subj = new Map();
  bySj.forEach((v, k) => { const f = focOf(v); if (f.n) subj.set(k, f.avg); });
  return { avg: A.avg, n: A.n, per: per.map(x => focOf(x).avg), subj };
}
function focDayHtml(d){
  const list = []; (S.blocks[d] || []).forEach(b => b && sess(b).forEach(x => { if (x.e && secOf(x) >= 60) list.push({ b, x }); }));
  if (!list.length) return "";
  list.sort((a, c) => a.x.s < c.x.s ? -1 : 1);
  const F = focRange(d, d), un = list.filter(r => !r.x.f).length;
  const best = F.per.map((v, k) => [v, k]).filter(([v]) => v).sort((a, c) => c[0] - a[0])[0];
  return `<div class="foc-l">${F.n ? `<b>${focEmoji(F.avg)} 집중도 ${F.avg.toFixed(1)}</b><span>${PERIODS.map(([p], k) => F.per[k] ? `${p} ${F.per[k].toFixed(1)}` : "").filter(Boolean).join(" · ")}</span>${best && F.n > 1 ? `<em>${PERIODS[best[1]][0]}에 가장 잘 됐어요</em>` : ""}` : `<span>세션을 평가하면 언제 집중이 잘 되는지 알려드려요</span>`}</div>
    <details class="dlog slog"${un ? " open" : ""}><summary>집중 세션 ${list.length}개${un ? ` · 평가 안 한 것 ${un}개` : ""}</summary>${list.map(({ b, x }) => `<div><span class="num">${hhmm(Date.parse(x.s))}</span><b>${esc(b.keyword)}</b><span>${fmtSec(secOf(x))}</span><span class="rate-s">${FOC.map(([e], i) => `<button class="${x.f === i + 1 ? "on" : ""}" data-rate="${i + 1}" data-id="${b.id}" data-s="${esc(x.s)}" title="${FOC[i][1]}">${e}</button>`).join("")}</span></div>`).join("")}</details>`;
}
function focWeekHtml(mon){
  const F = focRange(mon, addD(mon, 6)); if (!F.n) return "";
  const L = focByLen(mon, addD(mon, 6));
  const best = F.per.map((v, k) => [v, k]).filter(([v]) => v).sort((a, c) => c[0] - a[0])[0];
  const sj = [...F.subj].map(([id, v]) => [S.subjects.find(x => x.id === id), v]).filter(([x]) => x).sort((a, c) => c[1] - a[1]);
  return `<p class="note">${focEmoji(F.avg)} 집중도 <b>${F.avg.toFixed(1)}</b>/5 (${F.n}세션)${best ? ` · ${PERIODS[best[1]][0]}에 가장 잘 돼요 (${best[0].toFixed(1)})` : ""}${sj.length ? ` · ${sj.map(([x, v]) => `${esc(x.name)} ${v.toFixed(1)}`).join(", ")}` : ""}</p>${focLenHtml(L)}`;
}

// ---------- AI 퀴즈 · 오답노트 ----------
// 블럭·노트의 글자와 손글씨(이미지로 바꿔서)를 AI에게 보내 퀴즈를 받아요. 틀린 문제는 오답노트에 남고, 2번 연속 맞히면 해결돼요.
async function loadWrongs(){
  if (S.local) { S.wrongs = Object.values(LOCAL.db().wrongs || {}); return; }
  const since = new Date(Date.now() - 70 * 864e5).toISOString();
  const { data, error } = await sb.from("planner_wrongs").select("*").or(`status.eq.open,updated_at.gte.${since}`).order("due");
  if (error) return;
  const ids = new Set(data.map(r => r.id));
  S.wrongs = S.wrongs.filter(r => ids.has(r.id) || OB[kOf("planner_wrongs", r)]);
  data.forEach(r => ingestServer("planner_wrongs", r));
}
async function delWrong(id){
  S.wrongs = S.wrongs.filter(r => r.id !== id);
  if (S.local) { LOCAL.del("planner_wrongs", id); return; }
  delete OB[`planner_wrongs|${id}`]; delete BASE[`planner_wrongs|${id}`]; saveOB();
  const { error } = await sb.from("planner_wrongs").delete().eq("id", id);
  if (error) toast("삭제하지 못했어요: " + error.message);
}
// 필기 → 흰 바탕 검은 글씨 JPEG (페이지마다 한 장, 형광펜은 뺌)
async function inkImages(doc, ar, max = 3){
  const st = strokesOf(doc).filter(x => x.t !== "hl" && Array.isArray(x.p) && x.p.length);
  if (!st.length) return [];
  const PH = 1000 / ar, pages = new Map();
  st.forEach(x => { const pg = Math.max(0, Math.floor(Math.min(...x.p.map(q => q[1])))); if (!pages.has(pg)) pages.set(pg, []); pages.get(pg).push(x); });
  const out = [];
  for (const pg of [...pages.keys()].sort((a, b) => a - b).slice(0, max)) {
    const paths = pages.get(pg).map(x => { const m = strokeSvg(x, ar).match(/ d="([^"]+)"/); return m ? `<path d="${m[1]}"/>` : ""; }).join("");
    const W = 1400, H = Math.round(W / ar), y0 = (PH * pg).toFixed(2);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${y0} 1000 ${PH.toFixed(2)}" width="${W}" height="${H}"><rect x="0" y="${y0}" width="1000" height="${PH.toFixed(2)}" fill="#fff"/><g fill="#111">${paths}</g></svg>`;
    const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    try { await img.decode(); } catch (e) { continue; }
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.drawImage(img, 0, 0, W, H);
    out.push(c.toDataURL("image/jpeg", 0.85));
  }
  return out;
}
function quizSources(){
  const d = S.days[S.day] || {}, out = [];
  (S.blocks[S.day] || []).forEach((b, i) => {
    if (!b || !b.keyword.trim()) return;
    const n = strokesOf(b.ink).length, txt = [b.detail, b.check_note].filter(Boolean).join(" ").trim();
    if (!n && !txt) return;
    out.push({ kind: "blk", i, title: b.keyword.trim(), sub: `${SLOTS[i]}${n ? ` · ✏️ 필기 ${n}획` : ""}${txt ? ` · 메모 ${txt.length}자` : ""}`, sj: b.subject_id });
  });
  const nn = strokesOf(d.note_ink).length;
  if (nn || (d.note_text || "").trim()) out.push({ kind: "note", title: "오늘의 노트", sub: `${nn ? `✏️ 필기 ${nn}획` : ""}${(d.note_text || "").trim() ? ` · 글 ${(d.note_text || "").trim().length}자` : ""}` });
  return out;
}
async function makeQuiz(src, count){
  if (S.local || !sb) { toast("AI 퀴즈는 로그인하면 쓸 수 있어요"); return; }
  let text = "", images = [], topic = "", subject_id = null, block_id = null;
  if (src.kind === "blk") {
    const b = (S.blocks[S.day] || [])[src.i]; if (!b) return;
    topic = b.keyword.trim(); subject_id = b.subject_id || null; block_id = b.id;
    text = [b.keyword && `키워드: ${b.keyword}`, b.detail && `메모: ${b.detail}`, b.check_note && `회고: ${b.check_note}`].filter(Boolean).join("\n");
    images = await inkImages(b.ink, BLOCK_AR);
  } else if (src.kind === "note") {
    const d = S.days[S.day] || {}; topic = "오늘의 노트"; text = (d.note_text || "").trim(); images = await inkImages(d.note_ink, NOTE_AR);
  } else if (src.kind === "pdf") { text = src.text || ""; images = src.images || []; topic = src.topic; subject_id = src.sj || null; }
  else { text = src.text; topic = src.text.split("\n")[0].slice(0, 40); subject_id = src.sj || null; }
  if (!text.trim() && !images.length) { toast("퀴즈로 만들 내용이 없어요. 메모를 적거나 필기를 해 주세요"); return; }
  const sj = subject_id && S.subjects.find(x => x.id === subject_id);
  S.quiz = { st: "busy", src: { ...src, topic, subject_id, block_id }, count };
  openQuiz();
  try {
    const r = await fetch(CFG.supabaseUrl + "/functions/v1/ai", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await token(), apikey: CFG.supabaseAnonKey },
      body: JSON.stringify({ mode: "planner_quiz", text, images, topic, subject: sj ? sj.name : "", count }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "AI가 응답하지 않았어요");
    const qs = (j.result && j.result.questions) || [];
    if (!qs.length) { S.quiz = { st: "pick", err: (j.result && j.result.reason) || "문제를 만들 만한 내용이 부족했어요" }; openQuiz(); return; }
    S.quiz = { st: "run", mode: "new", title: j.result.title || topic, src: S.quiz.src, qs, i: 0, res: [], count };
  } catch (e) { S.quiz = { st: "pick", err: "퀴즈를 만들지 못했어요: " + e.message }; }
  if (S.modal === "quiz") openQuiz(); else toast("✦ 퀴즈가 준비됐어요 — 퀴즈·오답노트를 눌러 풀어요");
}
function startRetry(){
  const td = today(), open = S.wrongs.filter(w => w.status === "open").sort((a, b) => (a.due > td) - (b.due > td) || (a.due < b.due ? -1 : 1));
  if (!open.length) { toast("다시 풀 오답이 없어요 👏"); return; }
  S.quiz = { st: "run", mode: "retry", title: "오답 다시 풀기", qs: open.slice(0, 10).map(w => ({ kind: w.kind, q: w.q, choices: w.choices || [], answer: w.answer, explain: w.explain, concept: w.concept, wid: w.id })), i: 0, res: [] };
  openQuiz();
}
const normAns = v => String(v || "").toLowerCase().replace(/[\s.,·'"()\-/~、]/g, "");
const ansText = (q, a) => q.kind === "mc" ? (q.choices[Number(a)] ?? a) : a;
function answerQuiz(v, forced){
  const Q = S.quiz, q = Q && Q.qs[Q.i]; if (!q || Q.res[Q.i]) return;
  let ok;
  if (forced != null) ok = forced;
  else if (q.kind === "short") { ok = normAns(v) && (normAns(v) === normAns(q.answer) || normAns(q.answer).includes(normAns(v)) && normAns(v).length >= Math.max(2, normAns(q.answer).length * 0.6)); if (!ok) { Q.pend = v; openQuiz(); return; } }
  else ok = String(v) === String(q.answer);
  Q.res[Q.i] = { ok, my: q.kind === "short" ? (forced != null ? Q.pend : v) : String(v) }; Q.pend = null;
  const my = ansText(q, Q.res[Q.i].my), td = today();
  if (Q.mode === "retry") {
    const w = S.wrongs.find(x => x.id === q.wid);
    if (w) {
      w.last_at = new Date().toISOString(); w.my_answer = String(my || "");
      if (ok) { w.streak = (w.streak || 0) + 1; if (w.streak >= 2) w.status = "done"; else w.due = addD(td, 3); }
      else { w.streak = 0; w.wrong_count = (w.wrong_count || 0) + 1; w.due = addD(td, 1); }
      queue("planner_wrongs", w);
    }
  } else if (!ok) {
    const src = Q.src || {};
    const w = { id: uuid(), user_id: S.user ? S.user.id : null, subject_id: src.subject_id || null, block_id: src.block_id || null, source: src.topic || Q.title || "", kind: q.kind, q: q.q, choices: q.choices || [], answer: String(q.answer), explain: q.explain || "", concept: q.concept || "", my_answer: String(my || ""), wrong_count: 1, streak: 0, status: "open", due: addD(td, 1), last_at: new Date().toISOString(), created_at: new Date().toISOString() };
    S.wrongs.push(w); queue("planner_wrongs", w); q.wid = w.id;
  }
  openQuiz(); paintRecall();
}
function quizRunHtml(){
  const Q = S.quiz, q = Q.qs[Q.i], r = Q.res[Q.i], n = Q.qs.length;
  const okc = Q.res.filter(x => x && x.ok).length;
  const kindTxt = { mc: "객관식", ox: "OX", short: "단답" }[q.kind];
  let body = "";
  if (q.kind === "mc") body = `<div class="qz-ch">${q.choices.map((c, k) => { const cls = r ? (String(k) === String(q.answer) ? " right" : String(k) === r.my ? " wrong" : " dim") : ""; return `<button class="qz-c${cls}" data-qa="${k}"${r ? " disabled" : ""}><span>${"①②③④⑤"[k]}</span>${esc(c)}</button>`; }).join("")}</div>`;
  else if (q.kind === "ox") body = `<div class="qz-ox">${["O", "X"].map(o => { const cls = r ? (o === q.answer ? " right" : o === r.my ? " wrong" : " dim") : ""; return `<button class="qz-c${cls}" data-qa="${o}"${r ? " disabled" : ""}>${o === "O" ? "⭕ 맞다" : "❌ 아니다"}</button>`; }).join("")}</div>`;
  else body = r ? `<div class="qz-sa"><p>내 답: <b class="${r.ok ? "ok" : "no"}">${esc(r.my || "(빈칸)")}</b></p><p>정답: <b>${esc(q.answer)}</b></p></div>`
    : Q.pend != null ? `<div class="qz-sa"><p>내 답: <b>${esc(Q.pend || "(빈칸)")}</b></p><p>정답: <b>${esc(q.answer)}</b></p><p class="note">표현이 달라도 같은 뜻이면 맞은 걸로 해요.</p><div class="row"><button class="btn" data-qself="0">틀렸어요</button><button class="btn primary" data-qself="1">맞았어요</button></div></div>`
    : `<form id="qz-short" class="qz-short"><input placeholder="답을 적어요" autocomplete="off" maxlength="80"><button class="btn primary">확인</button></form><button class="lnk" data-qself="skip">모르겠어요 · 정답 보기</button>`;
  return `<div class="qz">
    <div class="qz-top"><small>${esc(Q.title)}</small><span class="num">${Q.i + 1} / ${n}</span><button class="ib" data-act="close" aria-label="닫기">×</button></div>
    <div class="qz-prog">${Q.qs.map((_, k) => `<i class="${Q.res[k] ? (Q.res[k].ok ? "ok" : "no") : k === Q.i ? "cur" : ""}"></i>`).join("")}</div>
    <div class="qz-meta"><span class="chip">${kindTxt}</span>${q.concept ? `<span class="chip ghost">${esc(q.concept)}</span>` : ""}${Q.mode === "retry" ? `<span class="chip ghost">오답 다시 풀기</span>` : ""}</div>
    <h3 class="qz-q">${esc(q.q)}</h3>
    ${body}
    ${r ? `<div class="qz-ex ${r.ok ? "ok" : "no"}"><b>${r.ok ? "정답이에요 🎉" : Q.mode === "retry" ? "또 틀렸어요 — 내일 다시 나와요" : "틀렸어요 — 오답노트에 넣었어요"}</b>${q.explain ? `<p>${esc(q.explain)}</p>` : ""}</div>
      <div class="row"><small class="note">${okc}문제 맞힘</small><button class="btn primary" data-act="qz-next">${Q.i + 1 < n ? "다음 ›" : "결과 보기"}</button></div>` : ""}
  </div>`;
}
function quizDoneHtml(){
  LS.set("b6:did-quiz", 1);
  const Q = S.quiz, n = Q.qs.length, ok = Q.res.filter(x => x && x.ok).length, wrong = n - ok;
  const solved = Q.mode === "retry" ? Q.qs.filter(q => { const w = S.wrongs.find(x => x.id === q.wid); return w && w.status === "done"; }).length : 0;
  return `<div class="qz">
    <div class="qz-top"><small>${esc(Q.title)}</small><span></span><button class="ib" data-act="close" aria-label="닫기">×</button></div>
    <div class="qz-score"><b class="num">${ok}<small>/${n}</small></b><span>${ok === n ? "완벽해요! 🔥" : ok / n >= 0.7 ? "잘했어요 🙂" : "괜찮아요, 오답노트로 다시 잡아요 💪"}</span></div>
    <div class="qz-sum">${Q.qs.map((q, k) => `<div class="${Q.res[k] && Q.res[k].ok ? "ok" : "no"}"><span>${Q.res[k] && Q.res[k].ok ? "✓" : "✗"}</span><p>${esc(q.q)}<small>정답: ${esc(ansText(q, q.answer))}</small></p></div>`).join("")}</div>
    <p class="note">${Q.mode === "retry" ? `2번 연속 맞혀 해결한 오답 ${solved}개 · 남은 오답 ${S.wrongs.filter(w => w.status === "open").length}개` : wrong ? `틀린 ${wrong}문제는 오답노트에 넣었어요. 내일 다시 풀어요.` : "틀린 문제가 없어요."}</p>
    <div class="row"><button class="btn" data-act="qz-notes">📝 오답노트</button>${Q.mode === "new" && Q.src ? `<button class="btn" data-act="qz-again">다른 문제로 다시</button>` : ""}<button class="btn primary" data-act="close">닫기</button></div>
  </div>`;
}
function quizPickHtml(){
  const Q = S.quiz || {}, src = quizSources(), open = S.wrongs.filter(w => w.status === "open"), due = open.filter(w => w.due <= today()).length;
  return `<h2>✦ AI 퀴즈</h2>
    <p class="note">블럭 메모와 <b>손글씨 필기</b>를 AI가 읽고 복습 퀴즈를 내요. 틀린 문제는 오답노트에 쌓이고, 2번 연속 맞히면 해결돼요.</p>
    ${Q.err ? `<p class="qz-err">${esc(Q.err)}</p>` : ""}
    <button class="qz-notes-b" data-act="qz-notes"><b>📝 오답노트</b><span>${open.length ? `남은 오답 ${open.length}개${due ? ` · 오늘 다시 풀 것 ${due}개` : ""}` : "아직 비어 있어요"}</span><em>›</em></button>
    <div class="qz-cnt"><span>문제 수</span>${[5, 10].map(n => `<button class="chip${(S.qzN || 5) === n ? " on" : ""}" data-qzn="${n}">${n}문제</button>`).join("")}</div>
    <h4>${S.day === today() ? "오늘" : `${md(S.day)}`} 공부한 것으로</h4>
    <div class="qz-src">${src.length ? src.map(x => `<button data-qzsrc="${x.kind}" data-i="${x.i ?? ""}">${x.sj && S.subjects.find(y => y.id === x.sj) ? `<i class="sjdot" style="--g:${esc(S.subjects.find(y => y.id === x.sj).color)}"></i>` : ""}<b>${esc(x.title)}</b><small>${esc(x.sub)}</small><em>퀴즈 만들기 ›</em></button>`).join("") : `<p class="note">블럭에 메모를 적거나 펜슬로 필기하면 여기서 고를 수 있어요.</p>`}</div>
    <h4>직접 붙여넣기</h4>
    <form id="qz-text" class="qz-text"><textarea rows="4" maxlength="6000" placeholder="교재·강의 노트 내용을 붙여넣어요"></textarea><div class="row">${S.subjects.length ? `<select id="qz-sj"><option value="">과목 없음</option>${S.subjects.filter(x => x.active !== false).map(x => `<option value="${x.id}">● ${esc(x.name)}</option>`).join("")}</select>` : "<span></span>"}<button class="btn ai">✦ 퀴즈 만들기</button></div></form>`;
}
function quizNotesHtml(){
  const f = (S.quiz && S.quiz.f) || "open", td = today();
  const list = S.wrongs.filter(w => w.status === f).sort((a, b) => f === "open" ? (a.due < b.due ? -1 : a.due > b.due ? 1 : b.wrong_count - a.wrong_count) : (a.updated_at || "") < (b.updated_at || "") ? 1 : -1);
  const open = S.wrongs.filter(w => w.status === "open"), due = open.filter(w => w.due <= td).length;
  return `<div class="qz-nh"><button class="ib" data-act="qz-back" aria-label="뒤로">‹</button><h2>📝 오답노트</h2><button class="ib" data-act="close" aria-label="닫기">×</button></div>
    <div class="qz-tabs"><button class="chip${f === "open" ? " on" : ""}" data-qzf="open">남은 오답 ${open.length}</button><button class="chip${f === "done" ? " on" : ""}" data-qzf="done">해결 ${S.wrongs.filter(w => w.status === "done").length}</button>
      ${open.length ? `<button class="btn ai" data-act="qz-retry">다시 풀기${due ? ` (오늘 ${due})` : ""}</button>` : ""}</div>
    <div class="wn-list">${list.length ? list.map(w => { const sj = w.subject_id && S.subjects.find(x => x.id === w.subject_id); return `<div class="wn" style="--g:${sj ? esc(sj.color) : "var(--line2)"}">
      <div class="wn-h">${sj ? `<span class="chip" style="color:${esc(sj.color)}">● ${esc(sj.name)}</span>` : ""}${w.concept ? `<span class="chip ghost">${esc(w.concept)}</span>` : ""}<small>${esc(w.source)}</small><button class="x" data-wdel="${w.id}" aria-label="삭제">×</button></div>
      <p class="wn-q">${esc(w.q)}</p>
      ${w.kind === "mc" ? `<ol class="wn-c">${(w.choices || []).map((c, k) => `<li class="${String(k) === String(w.answer) ? "right" : c === w.my_answer ? "wrong" : ""}">${esc(c)}</li>`).join("")}</ol>` : ""}
      <p class="wn-a">${w.kind !== "mc" ? `정답 <b>${esc(w.answer)}</b> · ` : ""}내 답 <s>${esc(w.my_answer || "(모름)")}</s></p>
      ${w.explain ? `<p class="wn-e">💡 ${esc(w.explain)}</p>` : ""}
      <div class="wn-f"><small>틀린 횟수 ${w.wrong_count} · 연속 정답 ${w.streak || 0}/2${w.status === "open" ? ` · 다음 ${w.due <= td ? "<b>오늘</b>" : md(w.due)}` : ""}</small>${w.status === "open" ? `<button class="chip" data-wdone="${w.id}">✓ 외웠어요</button>` : `<button class="chip" data-wopen="${w.id}">다시 넣기</button>`}</div>
    </div>`; }).join("") : `<p class="note center">${f === "open" ? "남은 오답이 없어요 👏" : "아직 해결한 오답이 없어요"}</p>`}</div>`;
}
function openQuiz(){
  const Q = S.quiz || (S.quiz = { st: "pick" });
  S.modal = "quiz";
  const html = Q.st === "busy" ? `<div class="qz-busy"><span class="spin"></span><b>노트를 읽고 문제를 만드는 중…</b><small>${esc((Q.src && Q.src.topic) || "")} · 손글씨가 많으면 20~40초쯤 걸려요</small></div>`
    : Q.st === "run" ? (Q.i >= Q.qs.length ? quizDoneHtml() : quizRunHtml())
    : Q.st === "notes" ? quizNotesHtml() : quizPickHtml();
  openModal(html); $(".mbox").classList.add("wz", "qzbox");
  const f = $("#qz-short input"); if (f) f.focus();
}
function wrongDueHtml(){
  const open = S.wrongs.filter(w => w.status === "open"); if (!open.length) return "";
  const due = open.filter(w => w.due <= today()).length;
  return `<button class="wn-due${due ? " has" : ""}" data-act="${due ? "qz-retry" : "qz-notes"}">📝 ${due ? `다시 풀 오답 <b>${due}</b>개` : `오답노트 ${open.length}개 · 오늘은 없어요`}<em>›</em></button>`;
}
function wrongWeek(mon){
  const sun = addD(mon, 6), inW = t => t && t.slice(0, 10) >= mon && t.slice(0, 10) <= sun;
  const added = S.wrongs.filter(w => inW(w.created_at)).length, solved = S.wrongs.filter(w => w.status === "done" && inW(w.updated_at || w.last_at)).length;
  const open = S.wrongs.filter(w => w.status === "open"), cc = {};
  open.forEach(w => { if (w.concept) cc[w.concept] = (cc[w.concept] || 0) + (w.wrong_count || 1); });
  return { added, solved, open: open.length, concepts: Object.entries(cc).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}(${v})`) };
}
function wrongWeekHtml(mon){
  const w = wrongWeek(mon); if (!w.added && !w.solved && !w.open) return "";
  return `<p class="note">📝 오답 새로 ${w.added} · 해결 ${w.solved} · 남음 ${w.open}${w.concepts.length ? ` · 자주 틀림: ${esc(w.concepts.slice(0, 3).join(", "))}` : ""}</p>`;
}

// 세션 길이 고르기 (집중 화면) — 진행 중인 뽀모도로면 지금 세션에도 바로 적용
function plenPickHtml(b, o){
  const cur = o && o.m === "pomo" ? [o.l || 25, o.r || 5] : plenFor(b), sj = subjOf(b);
  return `<div class="plen"><small>세션 길이${sj && sj.session_min ? ` · ${esc(sj.name)} 기본` : ""}</small><div>${PLENS.map(p => `<button class="chip${plenTxt(p) === plenTxt(cur) ? " on" : ""}" data-plen="${p.join(",")}" data-id="${b.id}">${p[0]}분 · 쉬기 ${p[1]}</button>`).join("")}<button class="chip${PLENS.some(p => plenTxt(p) === plenTxt(cur)) ? "" : " on"}" data-plen="custom" data-id="${b.id}">${PLENS.some(p => plenTxt(p) === plenTxt(cur)) ? "직접" : plenTxt(cur)}</button></div></div>`;
}
function setPlen(v, id){
  let p;
  if (v === "custom") {
    const a = prompt("집중 몇 분, 휴식 몇 분? (예: 40 8)", plenFor(id ? findById(id) : null).join(" ")); if (a == null) return;
    const m = a.match(/(\d+)\D+(\d+)/) || a.match(/(\d+)/); if (!m) return;
    const l = Math.max(5, Math.min(180, Number(m[1]))), r = Math.max(1, Math.min(60, Number(m[2] || Math.round(l / 5))));
    p = [l, r];
  } else p = v.split(",").map(Number);
  LS.set("b6:plen", p);
  const b = id && findById(id), o = b && openSess(b);
  if (o && o.m === "pomo") {
    o.l = p[0]; o.r = p[1]; queue("planner_blocks", b);
    if (secOf(o) >= p[0] * 60) toast(`이미 ${p[0]}분이 지났어요 — 곧 이번 라운드가 끝나요`);
  }
  if (b && subjOf(b) && subjOf(b).session_min) toast(`${subjOf(b).name} 기본 길이 대신 이번엔 ${plenTxt(p)}로 해요`);
  if (S.modal === "settings" || $(".plen-set")) openModal(settingsHtml());
  paintFocus(); tick(true);
}
// 세션 길이별 집중도 (실제로 집중한 길이 기준 · 평가한 세션만)
const LEN_B = [["30분 이하"], ["31~60분"], ["61~90분"], ["90분 넘게"]];
function focByLen(from, to){
  const B = LEN_B.map(([t]) => ({ t, w: 0, f: 0, n: 0 }));
  for (let d = from; d <= to; d = addD(d, 1)) (S.blocks[d] || []).forEach(b => b && sess(b).forEach(x => {
    if (!x.f || !x.e) return; const m = secOf(x) / 60, k = m <= 30.5 ? 0 : m <= 60.5 ? 1 : m <= 90.5 ? 2 : 3;
    B[k].w += secOf(x); B[k].f += secOf(x) * x.f; B[k].n++;
  }));
  return B.map(x => ({ ...x, avg: x.w ? x.f / x.w : 0 }));
}
function focLenHtml(L, card){
  const has = L.filter(x => x.n); if (!has.length) return "";
  const best = has.length > 1 ? [...has].sort((a, b) => b.avg - a.avg)[0] : null;
  const rows = L.map(x => `<div class="mk-r"><span class="mk-n">${x.t}</span><span class="mk-b fl"><i style="width:${x.avg / 5 * 100}%"></i></span><small class="num">${x.n ? `${focEmoji(x.avg)} ${x.avg.toFixed(1)} · ${x.n}회` : "—"}</small></div>`).join("");
  return `<h4>세션 길이별 집중도</h4>${rows}${best ? `<p class="note">👉 <b>${best.t}</b> 세션에서 집중이 가장 좋아요${best.t === "30분 이하" ? " — 25·5 뽀모도로가 잘 맞아요" : best.t === "31~60분" ? " — 50·10을 써 보세요" : " — 90·20 긴 몰입이 맞아요"}</p>` : `<p class="note">여러 길이로 세션을 평가해 보면 나한테 맞는 길이를 찾아 드려요.</p>`}`;
}

// ---------- PDF 교재 ----------
// 교재 PDF를 올려 두고 페이지 위에 바로 필기해요. 파일은 Storage(비공개)에, 이 기기에는 캐시로 남겨 다음부턴 바로 열려요.
const PDF_MAX = 50 * 1024 * 1024, PDF_CACHE = "inkday-pdf";
let pdfjsP = null;
function pdfjs(){
  return pdfjsP || (pdfjsP = import("./vendor/pdfjs/pdf.min.mjs").then(m => { m.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", location.href).href; return m; }));
}
const pdfOpts = data => ({ data, cMapUrl: new URL("./vendor/pdfjs/cmaps/", location.href).href, cMapPacked: true, standardFontDataUrl: new URL("./vendor/pdfjs/standard_fonts/", location.href).href });
const cacheKey = path => new URL(`./__pdf/${path}`, location.href).href;
async function cachePut(path, blob){ try { const c = await caches.open(PDF_CACHE); await c.put(cacheKey(path), new Response(blob, { headers: { "Content-Type": "application/pdf" } })); } catch (e) {} }
async function cacheGet(path){ try { const c = await caches.open(PDF_CACHE); const r = await c.match(cacheKey(path)); return r ? await r.arrayBuffer() : null; } catch (e) { return null; } }
async function cacheDel(path){ try { const c = await caches.open(PDF_CACHE); await c.delete(cacheKey(path)); } catch (e) {} }
const pageId = (book, n) => `${book.slice(0, 24)}${n.toString(16).padStart(12, "0")}`;
async function loadBooks(){
  if (S.local) { const db = LOCAL.db(); S.books = Object.values(db.books || {}); Object.values(db.book_pages || {}).forEach(p => S.pages[p.id] = p); return; }
  const { data, error } = await sb.from("planner_books").select("*").order("sort").order("created_at");
  if (error) return;
  const ids = new Set(data.map(r => r.id));
  S.books = S.books.filter(r => ids.has(r.id) || OB[kOf("planner_books", r)]);
  data.forEach(r => ingestServer("planner_books", r));
  if (data.length) { const pg = await sb.from("planner_book_pages").select("*"); if (!pg.error) pg.data.forEach(r => ingestServer("planner_book_pages", r)); }
}
async function loadBookPages(id){
  if (S.local) { Object.values(LOCAL.db().book_pages || {}).filter(p => p.book_id === id).forEach(p => S.pages[p.id] = p); return; }
  const { data, error } = await sb.from("planner_book_pages").select("*").eq("book_id", id);
  if (!error) data.forEach(r => ingestServer("planner_book_pages", r));
}
function ensurePage(book, n){ const id = pageId(book, n); return S.pages[id] || (S.pages[id] = { id, user_id: S.user ? S.user.id : null, book_id: book, page: n, ink: {} }); }
async function addBookFile(file){
  if (!file) return;
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) { toast("PDF 파일만 올릴 수 있어요"); return; }
  if (file.size > PDF_MAX) { toast(`50MB까지 올릴 수 있어요 (이 파일 ${(file.size / 1048576).toFixed(0)}MB) — 단원별로 나눠 올려 주세요`); return; }
  S.upBusy = file.name; paint();
  try {
    const lib = await pdfjs(), buf = await file.arrayBuffer();
    const doc = await lib.getDocument(pdfOpts(new Uint8Array(buf.slice(0)))).promise;
    const p1 = await doc.getPage(1), vp = p1.getViewport({ scale: 1 });
    const id = uuid(), uid = S.user ? S.user.id : "local", path = `${uid}/${id}.pdf`;
    const book = { id, user_id: S.user ? S.user.id : null, subject_id: null, title: file.name.replace(/\.pdf$/i, "").slice(0, 80), path, pages: doc.numPages, size: file.size, last_page: 1, page_ar: +(vp.width / vp.height).toFixed(4), sort: S.books.length, bookmarks: [], created_at: new Date().toISOString() };
    doc.destroy();
    if (!S.local) {
      const { error } = await sb.storage.from("planner-pdf").upload(path, file, { contentType: "application/pdf", upsert: true });
      if (error) throw error;
    }
    await cachePut(path, file);
    S.books.push(book); queue("planner_books", book);
    toast(`'${book.title}' (${book.pages}쪽)을 교재함에 넣었어요`);
  } catch (e) { toast("PDF를 올리지 못했어요: " + (e.message || e)); }
  S.upBusy = null; if (S.view === "books" && !S.bookId) paint();
}
async function delBook(id){
  const b = S.books.find(x => x.id === id); if (!b) return;
  if (!confirm(`'${b.title}'을 지울까요? 페이지 필기도 함께 지워져요.`)) return;
  S.books = S.books.filter(x => x.id !== id);
  Object.keys(S.pages).forEach(k => { if (S.pages[k].book_id === id) delete S.pages[k]; });
  await cacheDel(b.path);
  if (S.local) { const db = LOCAL.db(); delete db.books[id]; Object.keys(db.book_pages).forEach(k => { if (db.book_pages[k].book_id === id) delete db.book_pages[k]; }); LS.set("b6:local", db); paint(); return; }
  delete OB[`planner_books|${id}`]; delete BASE[`planner_books|${id}`];
  Object.keys(OB).forEach(k => { if (OB[k].table === "planner_book_pages" && OB[k].row.book_id === id) delete OB[k]; }); saveOB();
  await sb.storage.from("planner-pdf").remove([b.path]);
  const { error } = await sb.from("planner_books").delete().eq("id", id);
  if (error) toast("삭제하지 못했어요: " + error.message);
  paint();
}
async function bookData(b){
  let buf = await cacheGet(b.path);
  if (buf) return buf;
  if (S.local) throw new Error("이 기기에 파일이 없어요");
  const { data, error } = await sb.storage.from("planner-pdf").download(b.path);
  if (error) throw error;
  await cachePut(b.path, data);
  return await data.arrayBuffer();
}
function booksHtml(){
  if (S.bookId) {
    const b = S.books.find(x => x.id === S.bookId);
    if (!b) return `<div class="card center"><p class="note">교재를 찾지 못했어요.</p><a class="btn" href="#/books">교재함으로</a></div>`;
    const sj = subjOf({ subject_id: b.subject_id });
    return `<div class="rd" id="reader">
      <div class="rd-bar">
        <a class="ib" href="#/books" aria-label="교재함">‹</a>
        <button class="ib${S.rdSide ? " on" : ""}" data-act="rd-side" title="쪽 미리보기 · 책갈피 · 검색" aria-label="쪽 목록">☰</button>
        <div class="rd-t"><b>${esc(b.title)}</b>${sj ? `<small style="color:${esc(sj.color)}">● ${esc(sj.name)}</small>` : ""}</div>
        <span class="rd-pg"><input id="rd-page" type="number" inputmode="numeric" min="1" max="${b.pages}" value="${S.reader && S.reader.cur || b.last_page || 1}"><small>/ ${b.pages}</small></span>
        <button class="ib" data-act="rd-zoom" data-z="-1" title="작게">－</button><button class="ib" data-act="rd-zoom" data-z="1" title="크게">＋</button>
        <button class="ib rd-bm${(b.bookmarks || []).some(x => x.p === (S.reader && S.reader.cur || b.last_page || 1)) ? " on" : ""}" data-act="rd-mark" title="이 쪽 책갈피" aria-label="책갈피">🔖</button>
        <button class="chip" data-act="pdf-recall" title="이 쪽을 간격 복습에 넣기">🔁 복습</button>
        <button class="btn ai" data-act="pdf-quiz" title="지금 보는 쪽으로 AI 퀴즈">✦ 퀴즈</button>
      </div>
      ${layout() === "phone" ? `<div class="rd-ink">${inkbarHtml()}</div>` : ""}
      <aside class="rd-side${S.rdSide ? " on" : ""}" id="rd-side">${rdSideHtml(b)}</aside>
      <div class="rd-pages" id="rd-pages" style="--zw:${S.bookZoom || 1}"><p class="note center rd-load"><span class="spin"></span> 교재를 여는 중…</p></div>
    </div>`;
  }
  const list = [...S.books].sort((a, b) => (b.updated_at || b.created_at || "") < (a.updated_at || a.created_at || "") ? -1 : 1);
  return `<div class="bk">
    <div class="wk-h"><h2>📖 교재함</h2><span class="grow"></span><label class="btn primary bk-up">${S.upBusy ? `<span class="spin"></span> 올리는 중…` : "＋ PDF 교재 추가"}<input type="file" id="bk-file" accept="application/pdf,.pdf" hidden${S.upBusy ? " disabled" : ""}></label></div>
    <p class="note">교재·강의자료 PDF를 올리면 페이지 위에 애플펜슬로 바로 필기해요. 필기는 모든 기기에 맞춰지고, 보고 있는 쪽으로 <b>AI 퀴즈</b>를 만들거나 <b>간격 복습</b>에 넣을 수 있어요. (파일 하나 50MB까지)</p>
    <div class="bk-list">${list.length ? list.map(b => { const sj = subjOf({ subject_id: b.subject_id }), pct = b.pages ? Math.min(100, Math.round((b.last_page || 1) / b.pages * 100)) : 0, inked = Object.values(S.pages).filter(p => p.book_id === b.id && strokesOf(p.ink).length).length; return `<div class="bk-c" style="--g:${sj ? esc(sj.color) : "var(--line2)"}">
      <a class="bk-cover" href="#/books?id=${b.id}"><span>📄</span><b>${esc(b.title)}</b><small>${b.pages}쪽 · ${(b.size / 1048576).toFixed(1)}MB</small></a>
      <div class="bk-m">
        <div class="bk-bar"><i style="width:${pct}%"></i></div>
        <small>p.${b.last_page || 1} / ${b.pages} 까지 봤어요${inked ? ` · 필기한 쪽 ${inked}` : ""}${(b.bookmarks || []).length ? ` · 🔖 ${b.bookmarks.length}` : ""}</small>
        <div class="row">${S.subjects.length ? `<select data-bksj="${b.id}"><option value="">과목 없음</option>${S.subjects.map(x => `<option value="${x.id}"${b.subject_id === x.id ? " selected" : ""}>● ${esc(x.name)}</option>`).join("")}</select>` : "<span></span>"}
          <span><button class="chip" data-bkren="${b.id}">이름</button> <button class="x" data-bkdel="${b.id}" aria-label="삭제">×</button></span></div>
        <a class="btn" href="#/books?id=${b.id}&p=${b.last_page || 1}">이어 보기 ›</a>
      </div></div>`; }).join("") : `<div class="bk-empty"><span>📚</span><p>아직 교재가 없어요.<br>위의 <b>＋ PDF 교재 추가</b>로 올려 보세요.</p></div>`}</div>
  </div>`;
}
// 뷰어: 쪽 자리만 먼저 깔고, 화면 근처 쪽만 그려요(멀어지면 그림을 비워 메모리 아끼기)
function closeReader(){
  const R = S.reader; if (!R) return;
  R.io && R.io.disconnect(); R.tio && R.tio.disconnect(); R.cur && saveLastPage(R.id, R.cur, true);
  S.rdFind = null; S.rdQ = null;
  try { R.doc && R.doc.destroy(); } catch (e) {}
  S.reader = null;
}
async function mountReader(){
  const id = S.bookId, b = S.books.find(x => x.id === id), box = $("#rd-pages"); if (!b || !box) return;
  let R = S.reader;
  if (!R || R.id !== id) {
    closeReader();
    R = S.reader = { id, doc: null, cur: S.bookGo || b.last_page || 1, ars: {} };
    try {
      const [buf] = await Promise.all([bookData(b), loadBookPages(id)]);
      const lib = await pdfjs();
      R.doc = await lib.getDocument(pdfOpts(new Uint8Array(buf))).promise;
    } catch (e) { S.reader = null; box.innerHTML = `<div class="card center rd-err"><p>교재 파일을 열지 못했어요.<br><small class="note">${esc(e.message || String(e))}</small></p><p class="note">백업에서 되살렸거나 다른 기기에서 지운 경우 파일이 없을 수 있어요. 같은 PDF를 다시 연결하면 필기는 그대로 남아요.</p><label class="btn primary">📄 PDF 다시 연결<input type="file" id="rd-relink" accept="application/pdf,.pdf" hidden></label></div>`; return; }
    if (S.reader !== R) { try { R.doc.destroy(); } catch (e) {} return; }
  } else if (S.bookGo) R.cur = S.bookGo;
  const n = R.doc.numPages;
  box.innerHTML = Array.from({ length: n }, (_, i) => { const p = i + 1, pid = pageId(id, p); return `<div class="pg" data-p="${p}" data-pid="${pid}" style="--ar:${R.ars[p] || b.page_ar || 0.707}"><div class="pg-sheet"></div><span class="pg-n">${p}</span></div>`; }).join("");
  R.io && R.io.disconnect();
  R.io = new IntersectionObserver(ents => ents.forEach(en => { const el = en.target; if (en.isIntersecting) renderPage(R, el); else releasePage(el); }), { root: null, rootMargin: "120% 0px" });
  $$(".pg", box).forEach(el => R.io.observe(el));
  const go = box.querySelector(`.pg[data-p="${R.cur}"]`); if (go && R.cur > 1) go.scrollIntoView({ block: "start" });
  S.bookGo = null;
  const inp = $("#rd-page"); if (inp) inp.value = R.cur;
  mountSide();
  if (R.cur !== b.last_page) saveLastPage(id, R.cur);
  trackPage(R);
}
async function renderPage(R, el){
  const p = Number(el.dataset.p), sheet = el.querySelector(".pg-sheet");
  if (!sheet._ink) {
    const row = S.pages[el.dataset.pid];
    attach(sheet, { key: `pdf:${el.dataset.pid}`, doc: row && row.ink, ar: R.ars[p] || Number(el.style.getPropertyValue("--ar")) || 0.707,
      onChange: doc => { const r = ensurePage(R.id, p); r.ink = doc; queue("planner_book_pages", r); el.classList.toggle("inked", !!strokesOf(doc).length); } });
    el.classList.toggle("inked", !!(row && strokesOf(row.ink).length));
  }
  const w = Math.round(el.clientWidth * Math.min(2, devicePixelRatio || 1));
  if (el._w === w || el._busy) return;
  el._busy = true;
  try {
    const pg = await R.doc.getPage(p), v1 = pg.getViewport({ scale: 1 }), ar = v1.width / v1.height;
    if (Math.abs(ar - (R.ars[p] || 0)) > 0.002) { R.ars[p] = ar; el.style.setProperty("--ar", ar.toFixed(4)); }
    const vp = pg.getViewport({ scale: w / v1.width });
    let c = el.querySelector("canvas"); if (!c) { c = document.createElement("canvas"); c.className = "pg-c"; el.insertBefore(c, sheet); }
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    el._task && el._task.cancel();
    el._task = pg.render({ canvasContext: c.getContext("2d"), viewport: vp });
    await el._task.promise; el._w = w;
    if (S.rdQ) paintHl(R, el);
  } catch (e) { if (!e || e.name !== "RenderingCancelledException") console.warn("pdf", e); }
  el._busy = false; el._task = null;
}
function releasePage(el){
  el._task && el._task.cancel();
  const c = el.querySelector("canvas"); if (c) { c.width = 0; c.height = 0; c.remove(); }
  el._w = 0;
}
function trackPage(R){
  const box = $("#rd-pages"); if (!box) return;
  const on = () => {
    if (S.reader !== R) { removeEventListener("scroll", on); return; }
    const mid = innerHeight * 0.35; let best = null;
    for (const el of box.children) { const r = el.getBoundingClientRect(); if (r.top <= mid && r.bottom > mid) { best = el; break; } }
    if (!best) return;
    const p = Number(best.dataset.p); if (p === R.cur) return;
    R.cur = p; const inp = $("#rd-page"); if (inp && document.activeElement !== inp) inp.value = p;
    const bk = S.books.find(x => x.id === R.id), bm = $(".rd-bm"); if (bm && bk) bm.classList.toggle("on", (bk.bookmarks || []).some(x => x.p === p));
    $$(".th.cur").forEach(x => x.classList.remove("cur")); const th = document.querySelector(`.th[data-rdgo="${p}"]`); if (th) th.classList.add("cur");
    saveLastPage(R.id, p);
  };
  addEventListener("scroll", on, { passive: true });
}
let lpT;
function saveLastPage(id, p, now){
  const b = S.books.find(x => x.id === id); if (!b || b.last_page === p) return;
  clearTimeout(lpT);
  const go = () => { b.last_page = p; queue("planner_books", b); };
  if (now) go(); else lpT = setTimeout(go, 1500);
}
function rdGo(p){
  const R = S.reader, b = R && S.books.find(x => x.id === R.id); if (!b) return;
  p = Math.max(1, Math.min(b.pages, p));
  const el = document.querySelector(`.pg[data-p="${p}"]`); if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
}
// ---- 교재: 쪽 미리보기 · 책갈피 · 글자 검색 ----
function rdSideHtml(b){
  const tab = S.rdTab || "thumb", n = b.pages, R = S.reader, cur = (R && R.cur) || b.last_page || 1;
  const bms = [...(b.bookmarks || [])].sort((x, y) => x.p - y.p);
  const tabs = `<div class="rs-tabs">${[["thumb", "쪽"], ["mark", `책갈피${bms.length ? ` ${bms.length}` : ""}`], ["find", "검색"]].map(([k, t]) => `<button class="${tab === k ? "on" : ""}" data-rdtab="${k}">${t}</button>`).join("")}<button class="ib" data-act="rd-side" aria-label="닫기">×</button></div>`;
  let body = "";
  if (tab === "thumb") body = `<div class="rs-th" id="rs-th">${Array.from({ length: n }, (_, i) => { const p = i + 1, pid = pageId(b.id, p), ink = S.pages[pid] && strokesOf(S.pages[pid].ink).length, bm = bms.some(x => x.p === p); return `<button class="th${p === cur ? " cur" : ""}" data-rdgo="${p}" style="--ar:${(R && R.ars[p]) || b.page_ar || 0.707}"><span class="th-c"></span><small>${p}${ink ? " ✎" : ""}${bm ? " 🔖" : ""}</small></button>`; }).join("")}</div>`;
  else if (tab === "mark") body = `<div class="rs-bm">${bms.length ? bms.map(x => `<div class="rs-bmi"><button class="lnk" data-rdgo="${x.p}"><b>p.${x.p}</b>${x.t ? ` ${esc(x.t)}` : ""}</button><button class="chip" data-bmedit="${x.p}">메모</button><button class="x" data-bmdel="${x.p}" aria-label="삭제">×</button></div>`).join("") : `<p class="note">읽다가 위의 🔖를 누르면 이 쪽이 책갈피에 들어가요. 메모도 붙일 수 있어요.</p>`}
    <button class="btn" data-act="rd-mark">🔖 지금 쪽(p.${cur}) ${bms.some(x => x.p === cur) ? "책갈피 빼기" : "책갈피"}</button></div>`;
  else { const F = S.rdFind; body = `<form id="rd-find" class="rs-f"><input id="rd-q" type="search" placeholder="교재에서 찾기 (예: 정규화)" value="${esc(S.rdQ || "")}" enterkeyhint="search"><button class="btn">찾기</button></form>
    <div class="rs-res" id="rs-res">${F ? rdFindHtml(F) : `<p class="note">글자가 들어 있는 PDF라면 모든 쪽에서 찾아 노랗게 표시해요. 스캔한 PDF(사진)는 찾을 수 없어요.</p>`}</div>`; }
  return tabs + body;
}
function rdFindHtml(F){
  const head = F.busy ? `<p class="note"><span class="spin"></span> ${F.done}/${F.total}쪽 찾는 중…</p>` : `<p class="note">'${esc(F.q)}' — ${F.hits.length ? `${F.hits.length}쪽에서 ${F.cnt}곳` : F.noText ? "이 PDF에는 글자 정보가 없어요 (스캔본)" : "찾지 못했어요"}</p>`;
  return head + F.hits.slice(0, 300).map(h => `<button class="rs-hit" data-rdgo="${h.p}"><b>p.${h.p}</b><span>${h.snip}</span></button>`).join("");
}
function paintSide(){ const el = $("#rd-side"), b = S.books.find(x => x.id === S.bookId); if (!el || !b) return; const sc = (el.querySelector(".rs-th, .rs-res, .rs-bm") || {}).scrollTop || 0; el.innerHTML = rdSideHtml(b); el.classList.toggle("on", !!S.rdSide); const l = el.querySelector(".rs-th, .rs-res, .rs-bm"); if (l) l.scrollTop = sc; mountSide(); }
function mountSide(){
  const R = S.reader, list = $("#rs-th"); if (!R || !R.doc || !list || !S.rdSide) return;
  R.tio && R.tio.disconnect();
  R.tio = new IntersectionObserver(ents => ents.forEach(en => { if (en.isIntersecting) { R.tio.unobserve(en.target); renderThumb(R, en.target); } }), { root: list, rootMargin: "300px 0px" });
  $$(".th", list).forEach(el => R.tio.observe(el));
  const cur = list.querySelector(".th.cur"); if (cur && !list._scrolled) { cur.scrollIntoView({ block: "center" }); list._scrolled = true; }
}
async function renderThumb(R, el){
  try {
    const pg = await R.doc.getPage(Number(el.dataset.rdgo)), v1 = pg.getViewport({ scale: 1 }), W = Math.round(110 * Math.min(2, devicePixelRatio || 1));
    const vp = pg.getViewport({ scale: W / v1.width }), c = document.createElement("canvas");
    c.width = W; c.height = Math.round(vp.height);
    await pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    if (S.reader === R) el.querySelector(".th-c").replaceChildren(c);
  } catch (e) {}
}
// 쪽 글자 + 위치 (검색 · 하이라이트 · 퀴즈에 같이 써요)
async function pageText(R, p){
  R.texts = R.texts || {};
  if (R.texts[p]) return R.texts[p];
  const lib = await pdfjs(), pg = await R.doc.getPage(p), v1 = pg.getViewport({ scale: 1 }), tc = await pg.getTextContent();
  const items = tc.items.filter(x => x.str && x.str.trim()).map(x => {
    const t = lib.Util.transform(v1.transform, x.transform), h = Math.hypot(t[2], t[3]) || 10;
    return { s: x.str, k: x.str.replace(/\s+/g, "").toLowerCase(), box: [t[4] / v1.width, (t[5] - h) / v1.height, (x.width * v1.scale) / v1.width, (h * 1.2) / v1.height] };
  });
  return R.texts[p] = { items, all: items.map(x => x.s).join(" ").replace(/\s+/g, " ") };
}
const findKey = q => q.replace(/\s+/g, "").toLowerCase();
async function rdFind(q){
  const R = S.reader; if (!R || !R.doc) return;
  q = q.trim(); S.rdQ = q || null; $$(".pg-hl").forEach(x => x.remove());
  if (!q) { S.rdFind = null; paintSide(); return; }
  const key = findKey(q), n = R.doc.numPages, F = S.rdFind = { q, hits: [], cnt: 0, done: 0, total: n, busy: true, noText: true };
  paintSide();
  for (let p = 1; p <= n; p++) {
    if (S.rdFind !== F || S.reader !== R) return;
    const T = await pageText(R, p).catch(() => ({ items: [], all: "" }));
    if (T.items.length) F.noText = false;
    const flat = T.all.replace(/\s+/g, "").toLowerCase();
    let c = 0, i = flat.indexOf(key); while (i >= 0) { c++; i = flat.indexOf(key, i + key.length); }
    if (c) {
      const lo = T.all.toLowerCase(), j = lo.indexOf(q.toLowerCase()), at = j >= 0 ? j : 0;
      const snip = esc(T.all.slice(Math.max(0, at - 24), at)) + (j >= 0 ? `<mark>${esc(T.all.slice(at, at + q.length))}</mark>` : "") + esc(T.all.slice(at + (j >= 0 ? q.length : 0), at + q.length + 40));
      F.hits.push({ p, snip }); F.cnt += c;
    }
    F.done = p;
    if (p % 8 === 0 || p === n) { const r = $("#rs-res"); if (r) r.innerHTML = rdFindHtml(F); await new Promise(res => setTimeout(res, 0)); }
  }
  F.busy = false; const r = $("#rs-res"); if (r) r.innerHTML = rdFindHtml(F);
  $$(".pg").forEach(el => { if (el._w) paintHl(R, el); });
  if (F.hits.length && !F.hits.some(h => h.p === R.cur)) rdGo(F.hits[0].p);
}
async function paintHl(R, el){
  el.querySelectorAll(".pg-hl").forEach(x => x.remove());
  const q = S.rdQ; if (!q) return;
  const key = findKey(q), T = await pageText(R, Number(el.dataset.p)).catch(() => null); if (!T) return;
  T.items.forEach(it => {
    if (!(it.k.includes(key) || (key.length > 2 && key.includes(it.k) && it.k.length >= 2))) return;
    const d = document.createElement("i"); d.className = "pg-hl";
    d.style.cssText = `left:${it.box[0] * 100}%;top:${it.box[1] * 100}%;width:${it.box[2] * 100}%;height:${it.box[3] * 100}%`;
    el.appendChild(d);
  });
}
function toggleMark(p){
  const R = S.reader, b = R && S.books.find(x => x.id === R.id); if (!b) return;
  p = p || R.cur;
  const bm = [...(b.bookmarks || [])], i = bm.findIndex(x => x.p === p);
  if (i >= 0) { bm.splice(i, 1); toast(`p.${p} 책갈피를 뺐어요`); } else { bm.push({ p, t: "" }); toast(`p.${p}에 책갈피 🔖`); }
  b.bookmarks = bm; queue("planner_books", b);
  const btn = $(".rd-bm"); if (btn) btn.classList.toggle("on", bm.some(x => x.p === R.cur));
  if (S.rdSide) paintSide();
}
async function relinkBook(file){
  const b = S.books.find(x => x.id === S.bookId); if (!b || !file) return;
  if (file.size > PDF_MAX) { toast("50MB까지 올릴 수 있어요"); return; }
  try {
    const lib = await pdfjs(), doc = await lib.getDocument(pdfOpts(new Uint8Array(await file.arrayBuffer()))).promise, n = doc.numPages; doc.destroy();
    if (n !== b.pages && !confirm(`쪽 수가 달라요 (원래 ${b.pages}쪽 · 이 파일 ${n}쪽). 그래도 연결할까요? 필기 위치가 어긋날 수 있어요.`)) return;
    if (!S.local) { const { error } = await sb.storage.from("planner-pdf").upload(b.path, file, { contentType: "application/pdf", upsert: true }); if (error) throw error; }
    await cachePut(b.path, file);
    if (n !== b.pages) { b.pages = n; queue("planner_books", b); }
    toast("다시 연결했어요"); paint();
  } catch (e) { toast("연결하지 못했어요: " + (e.message || e)); }
}

// 지금 보는 쪽: PDF 그림 + 필기를 한 장으로, 글자도 같이 → AI 퀴즈
async function pageSnapshot(R, p){
  const pg = await R.doc.getPage(p), v1 = pg.getViewport({ scale: 1 }), W = 1400, vp = pg.getViewport({ scale: W / v1.width });
  const c = document.createElement("canvas"); c.width = W; c.height = Math.round(vp.height);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: g, viewport: vp }).promise;
  const row = S.pages[pageId(R.id, p)], st = strokesOf(row && row.ink);
  if (st.length) {
    const ar = v1.width / v1.height, PH = 1000 / ar;
    const paths = st.map(x => { const m = strokeSvg(x, ar).match(/ d="([^"]+)"/); if (!m) return ""; const hl = x.t === "hl", col = /^#/.test(x.c || "") ? x.c : (TOKEN_HEX[x.c] || "#1d1d1f"); return `<path d="${m[1]}" fill="${col}"${hl ? ' fill-opacity=".35"' : ""}/>`; }).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${PH.toFixed(2)}" width="${c.width}" height="${c.height}">${paths}</svg>`;
    const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    try { await img.decode(); g.drawImage(img, 0, 0, c.width, c.height); } catch (e) {}
  }
  let text = "";
  try { text = (await pageText(R, p)).all.trim(); } catch (e) {}
  return { img: c.toDataURL("image/jpeg", 0.8), text };
}
async function pdfQuiz(span){
  if (S.local || !sb) { toast("AI 퀴즈는 로그인하면 쓸 수 있어요"); return; }
  const R = S.reader, b = R && S.books.find(x => x.id === R.id); if (!R || !R.doc || !b) return;
  const from = R.cur, to = Math.min(b.pages, from + span - 1);
  toast(span > 1 ? `${from}~${to}쪽을 읽는 중…` : `${from}쪽을 읽는 중…`);
  const shots = [];
  for (let p = from; p <= to; p++) shots.push(await pageSnapshot(R, p));
  const text = shots.map((x, i) => x.text ? `[${from + i}쪽]\n${x.text}` : "").filter(Boolean).join("\n\n").slice(0, 6000);
  makeQuiz({ kind: "pdf", text, images: shots.map(x => x.img), topic: `${b.title} p.${from}${to > from ? `–${to}` : ""}`, sj: b.subject_id }, S.qzN || 5);
}

// ---------- 온보딩 ----------
// 처음 연 사람에게: ① 이 앱이 뭘 하는지 ② 과목·시험 ③ 집중 방식 ④ 오늘 첫 블럭 ⑤ 기기 설정 — 2분이면 바로 공부를 시작할 수 있게.
// 그 다음엔 오늘 화면의 '시작 체크리스트'가 핵심 기능을 하나씩 직접 해 보게 이끌어요.
const ONB_N = 6, UNITS = ["쪽", "강", "문제", "단원", "회독"];
function onbNew(){ return { step: 0, sj: [{ name: "", exam: "", date: "", total: "", unit: "쪽" }], plen: LS.get("b6:plen", [25, 5]).join(","), tmode: LS.get("b6:tmode", "free"), slot: Math.min(5, Math.max(0, Math.floor((new Date().getHours() - 6) / 3))), fsj: 0, kw: "" }; }
function openOnb(){ S.onb = S.onb || onbNew(); S.modal = "onb"; openModal(onbHtml()); $(".mbox").classList.add("wz", "onbbox"); const f = $(".mbox input:not([type=date])"); f && S.onb.step === 1 && !S.onb.sj[0].name && f.focus(); }
function onbRead(){
  const O = S.onb; if (!O) return;
  $$("[data-onbsj]").forEach(el => { const [i, k] = el.dataset.onbsj.split(":"); if (O.sj[i]) O.sj[i][k] = el.value; });
  const kw = $("#onb-kw"); if (kw) O.kw = kw.value;
  const sl = $("#onb-slot"); if (sl) O.slot = Number(sl.value);
  const fs = $("#onb-fsj"); if (fs) O.fsj = Number(fs.value);
}
const onbSubjects = () => S.onb.sj.filter(x => x.name.trim());
function onbHtml(){
  const O = S.onb, st = O.step;
  const dots = `<div class="onb-dots">${Array.from({ length: ONB_N }, (_, i) => `<i class="${i === st ? "on" : i < st ? "done" : ""}"></i>`).join("")}</div>`;
  const nav = (next = "다음", skip) => `<div class="onb-nav">${st ? `<button class="btn ghost" data-act="onb-prev">‹ 이전</button>` : `<button class="btn ghost" data-act="onb-skip">건너뛰기</button>`}<span class="grow"></span>${skip ? `<button class="btn ghost" data-act="onb-next" data-skip="1">${skip}</button>` : ""}<button class="btn primary" data-act="onb-next">${next}</button></div>`;
  let body = "";
  if (st === 0) body = `<div class="onb-hero"><span class="mark big">${MARK}</span><h2>${APP_NAME}에 오신 걸 환영해요</h2><p>일정을 빽빽하게 채우는 플래너가 아니라,<br><b>같은 시간을 공부해도 더 많이 남게</b> 돕는 플래너예요.</p></div>
    <div class="onb-loop">
      <div><span>▦</span><b>계획</b><small>하루를 6블럭으로 나누고 <br>꼭 지킬 ★코어 하나</small></div><i>›</i>
      <div><span>⏱</span><b>집중</b><small>타이머로 순공 시간을 재고 <br>딴짓과 집중도를 기록</small></div><i>›</i>
      <div><span>🔁</span><b>기억</b><small>간격 복습 · AI 퀴즈 · <br>오답노트로 다시 꺼내기</small></div>
    </div>
    <p class="note center">2분이면 시작 준비가 끝나요. 나중에 설정에서 언제든 바꿀 수 있어요.</p>${nav("시작하기")}`;
  else if (st === 1) body = `<h2>📚 무엇을 준비하고 있나요?</h2><p class="note">과목과 시험 날짜, 범위를 넣으면 <b>D-day</b>와 <b>하루에 해야 할 양</b>을 계산해 줘요. 과목만 적어도 괜찮아요.</p>
    <div class="onb-sj">${O.sj.map((x, i) => `<div class="onb-sjr">
      <input data-onbsj="${i}:name" value="${esc(x.name)}" placeholder="과목 (예: 정보처리기사, 영어)" maxlength="30">
      <input data-onbsj="${i}:exam" value="${esc(x.exam)}" placeholder="시험 이름 (예: 정보처리기사 필기)" maxlength="40">
      <label><small>시험일</small><input type="date" data-onbsj="${i}:date" value="${esc(x.date)}" min="${today()}"></label>
      <label><small>전체 범위</small><span><input type="number" inputmode="numeric" min="0" data-onbsj="${i}:total" value="${esc(x.total)}" placeholder="600"><select data-onbsj="${i}:unit">${UNITS.map(u => `<option${x.unit === u ? " selected" : ""}>${u}</option>`).join("")}</select></span></label>
      ${O.sj.length > 1 ? `<button class="x" data-onbdel="${i}" aria-label="빼기">×</button>` : ""}</div>`).join("")}</div>
    ${O.sj.length < 4 ? `<button class="chip" data-act="onb-addsj">＋ 과목 더</button>` : ""}
    ${nav("다음", "나중에 할게요")}`;
  else if (st === 2) body = `<h2>⏱ 어떻게 집중할까요?</h2><p class="note">블럭의 ▶를 누르면 타이머가 돌아요. 끝나면 집중이 어땠는지 한 번 눌러 남기고, 그게 쌓이면 <b>언제·얼마나 길게</b> 공부할 때 잘 되는지 알려드려요.</p>
    <div class="onb-opt"><b>타이머 방식</b><div>${[["free", "자유", "끝날 때 직접 멈춰요"], ["pomo", "🍅 뽀모도로", "정해진 시간마다 쉬어요"]].map(([v, t, d]) => `<button class="onb-card${O.tmode === v ? " on" : ""}" data-onbt="${v}"><b>${t}</b><small>${d}</small></button>`).join("")}</div></div>
    <div class="onb-opt"><b>한 번에 집중하는 길이</b><div>${[["25,5", "25분 + 5분", "처음이거나 집중이 짧을 때"], ["50,10", "50분 + 10분", "대부분의 시험 공부"], ["90,20", "90분 + 20분", "깊게 파고드는 공부"]].map(([v, t, d]) => `<button class="onb-card${O.plen === v ? " on" : ""}" data-onbp="${v}"><b>${t}</b><small>${d}</small></button>`).join("")}</div>
    <p class="note">모르겠으면 25분으로 시작해 보세요. 일주일 쓰고 나면 주간 화면에서 길이별 집중도를 비교해 줘요.</p></div>
    ${nav()}`;
  else if (st === 3) { const sjs = onbSubjects(); body = `<h2>▦ 오늘 첫 블럭을 만들어 볼까요?</h2><p class="note">하루는 <b>오전·오후·저녁 × 2 = 6블럭</b>이에요. 블럭 하나엔 할 일 하나만, 짧은 키워드로 적어요.</p>
    <div class="onb-blk">
      <label><small>언제</small><select id="onb-slot">${SLOTS.map((t, i) => `<option value="${i}"${O.slot === i ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      ${sjs.length ? `<label><small>과목</small><select id="onb-fsj">${sjs.map((x, i) => `<option value="${i}"${O.fsj === i ? " selected" : ""}>● ${esc(x.name)}</option>`).join("")}<option value="-1"${O.fsj === -1 ? " selected" : ""}>과목 없음</option></select></label>` : ""}
      <label class="grow"><small>무엇을</small><input id="onb-kw" value="${esc(O.kw)}" placeholder="${sjs.length ? `${esc(sjs[0].name)} 1단원 읽기` : "예: 영단어 Day 1"}" maxlength="40"></label>
    </div>
    <p class="note">이 블럭이 오늘의 <b>★코어</b>가 돼요. 오늘 하나만 지킨다면 이것!</p>
    ${nav("만들기", "건너뛰기")}`; }
  else if (st === 4) body = `<h2>📱 이 기기에 맞게</h2>
    <div class="onb-tips">
      ${isIOS() && !standalone() ? `<div><span>⬆︎</span><p><b>홈 화면에 추가</b>하면 앱처럼 열리고 알림도 받을 수 있어요.<br><small>사파리 아래 공유 버튼 → '홈 화면에 추가'</small></p></div>` : ""}
      <div><span>🔔</span><p><b>알림</b> — 아침 계획 · 저녁 회고 · 블럭 시작 · 뽀모도로 끝을 알려 줘요.</p><button class="chip" data-act="notify">켜기</button></div>
      <div><span>✎</span><p><b>애플펜슬</b>은 어디서든 바로 써져요. 손바닥은 무시하고, 손가락으로는 화면을 넘겨요.${layout() !== "phone" ? "<br><small>마우스로 쓰려면 위쪽 ✍︎ 버튼을 켜요.</small>" : ""}</p></div>
      ${S.local ? `<div><span>☁︎</span><p><b>지금은 이 기기에만 저장</b>돼요. 로그인하면 아이폰·아이패드·맥이 실시간으로 맞춰져요.</p></div>` : `<div><span>☁︎</span><p>같은 계정으로 다른 기기에서 열면 <b>실시간으로 맞춰져요</b>.</p></div>`}
    </div>${nav()}`;
  else { const sjs = onbSubjects(); body = `<div class="onb-hero"><span class="onb-big">🎉</span><h2>준비 끝!</h2><p>${[sjs.length ? `과목 <b>${sjs.map(x => esc(x.name)).join(", ")}</b>` : "", `<b>${O.plen.replace(",", "분 + ")}분</b> ${O.tmode === "pomo" ? "뽀모도로" : "자유 타이머"}`, O.kw.trim() ? `오늘 ${SLOTS[O.slot]}에 <b>★ ${esc(O.kw.trim())}</b>` : ""].filter(Boolean).join(" · ")}</p></div>
    <p class="note center">오늘 화면 맨 위의 <b>시작 체크리스트</b>가 나머지 기능(복습 · AI 퀴즈 · PDF 교재 · 회고)을 하나씩 안내해 줘요.</p>
    <div class="onb-nav"><button class="btn ghost" data-act="onb-prev">‹ 이전</button><span class="grow"></span><button class="btn primary" data-act="onb-done">공부 시작하기</button></div>`; }
  return `${dots}<div class="onb">${body}</div>`;
}
function onbFinish(){
  const O = S.onb; if (!O) return;
  const made = onbSubjects().map(x => addSubject({ name: x.name.trim().slice(0, 30), exam_name: x.exam.trim(), exam_date: x.date || null, total_units: Math.max(0, Number(x.total) || 0), unit_label: x.unit || "쪽" }));
  LS.set("b6:plen", O.plen.split(",").map(Number)); LS.set("b6:tmode", O.tmode);
  if (O.kw.trim()) {
    const b = ensureBlock(today(), O.slot);
    if (!b.keyword.trim()) { b.keyword = O.kw.trim().slice(0, 40); b.tag = "core"; if (made[O.fsj]) b.subject_id = made[O.fsj].id; queue("planner_blocks", b); }
    else toast(`${SLOTS[O.slot]}엔 이미 블럭이 있어서 그대로 뒀어요`);
  }
  LS.set("b6:onb", 1); LS.set("b6:cl-off", 0);
  S.onb = null; closeModal();
  if (S.view !== "day" || S.day !== today()) location.hash = "#/"; else paint();
  toast("좋아요! 첫 블럭의 ▶를 눌러 시작해 보세요");
}
// 이미 쓰던 사람에겐 안내를 띄우지 않아요
function isNewUser(){
  return !S.subjects.length && !S.goals.length && !S.routines.length && !S.recalls.length && !S.books.length
    && !Object.values(S.blocks).some(a => a.some(b => b && b.keyword.trim()));
}
function maybeOnb(){
  if (LS.get("b6:onb", 0)) return;
  if (!isNewUser()) { LS.set("b6:onb", 1); LS.set("b6:cl-off", LS.get("b6:cl-off", 1)); return; }
  S.onb = onbNew(); openOnb();
}
// 시작 체크리스트: 직접 해 보면 저절로 체크돼요
function clItems(){
  const bl = Object.values(S.blocks).flat().filter(Boolean), ss = bl.flatMap(b => sess(b));
  return [
    ["sj", "📚", "과목·시험 등록", "D-day와 하루 분량 계산", !!S.subjects.length, `data-act="subjects"`],
    ["blk", "▦", "블럭에 과목 붙이기", "공부 시간이 과목별로 쌓여요", bl.some(b => b.subject_id), `data-cl="blk"`],
    ["timer", "⏱", "타이머로 한 번 집중", "블럭의 ▶ → 순공 시간", ss.some(x => x.e), `data-cl="timer"`],
    ["rate", "🙂", "집중도 남기기", "끝날 때 한 번 탭", ss.some(x => x.f), `data-cl="timer"`],
    ["recall", "🔁", "복습 하나 넣기", "잊을 때쯤 다시 보여줘요", !!S.recalls.length, `data-cl="recall"`],
    ["quiz", "✦", "AI 퀴즈 풀어 보기", "필기·메모로 문제 만들기", !!LS.get("b6:did-quiz", 0) || !!S.wrongs.length, `data-act="quiz"`],
    ["book", "📖", "PDF 교재 올리기", "교재 위에 바로 필기", !!S.books.length, `data-cl="book"`],
    ["pm", "☾", "저녁 회고 한 번", "오늘을 3분 돌아보기", Object.values(S.days).some(d => d && d.reviewed_at), `data-act="wiz-pm"`],
  ];
}
function startClHtml(){
  if (LS.get("b6:cl-off", 0) || S.day !== today() || !LS.get("b6:onb", 0)) return "";
  const it = clItems(), n = it.filter(x => x[4]).length;
  if (n === it.length) return `<section class="card scl done"><div class="scl-h"><b>🎉 시작 체크리스트 완료!</b><span class="grow"></span><button class="chip" data-act="cl-off">닫기</button></div><p class="note">핵심 기능을 다 써 봤어요. 이제 주간 화면에서 순공 · 집중도 · 복습 흐름을 확인해 보세요.</p></section>`;
  const next = it.find(x => !x[4]);
  return `<section class="card scl"><div class="scl-h"><b>🚀 시작 체크리스트</b><small>${n}/${it.length}</small><span class="grow"></span><button class="ib" data-act="cl-off" title="숨기기 (설정에서 다시 켤 수 있어요)" aria-label="숨기기">×</button></div>
    <div class="scl-bar"><i style="width:${n / it.length * 100}%"></i></div>
    <div class="scl-l">${it.map(([k, e, t, d, ok, a]) => `<button class="scl-i${ok ? " ok" : ""}${next && next[0] === k ? " nx" : ""}" ${a}><span>${ok ? "✓" : e}</span><b>${t}</b><small>${d}</small></button>`).join("")}</div></section>`;
}
let clT;
function paintStart(){ const el = $("#startcl"); if (el) el.innerHTML = startClHtml(); }
function clGo(k){
  if (k === "blk" || k === "timer") {
    const el = $("#blocks"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    toast(k === "blk" ? "블럭을 누르면 과목을 고를 수 있어요" : "할 일이 적힌 블럭의 ▶를 눌러 타이머를 시작해요"); return;
  }
  if (k === "recall") { const r = $("#recall") || tdToggle("recall", true); if (r) { r.scrollIntoView({ behavior: "smooth", block: "center" }); const i = r.querySelector("input"); i && setTimeout(() => i.focus(), 400); } return; }
  if (k === "book") location.hash = "#/books";
}

// ---------- 연속 공부 (스트릭) ----------
// '공부한 날' = 순공 25분 이상 또는 복습을 1개라도 한 날. 오늘을 아직 못 채워도 어제까지 이어졌으면 끊기지 않아요.
const STREAK_MIN = 25, STREAK_MS = [3, 7, 14, 30, 50, 100, 200, 365];
async function loadStreak(){
  const from = addD(today(), -400);
  if (S.local) { const m = {}; Object.values(LOCAL.db().blocks).forEach(b => { if (b.day >= from) m[b.day] = (m[b.day] || 0) + actualSec(b); }); S.stk = m; return; }
  const m = {}; let off = 0;
  for (;;) {
    const { data, error } = await sb.from("planner_blocks").select("day,sessions,distractions").gte("day", from).range(off, off + 999);
    if (error) return;
    data.forEach(b => { m[b.day] = (m[b.day] || 0) + actualSec(b); });
    if (data.length < 1000) break; off += 1000;
  }
  S.stk = m;
}
function studyMap(){
  const m = { ...(S.stk || {}) };
  Object.entries(S.blocks).forEach(([d, a]) => { m[d] = (a || []).reduce((t, b) => t + (b ? actualSec(b) : 0), 0); });   // 화면에 불러온 날은 최신값
  return m;
}
function streakInfo(){
  const m = studyMap(), rv = new Set(); S.recalls.forEach(r => (r.history || []).forEach(h => rv.add(h.d)));
  const ok = d => (m[d] || 0) >= STREAK_MIN * 60 || rv.has(d);
  const td = today(), todayOk = ok(td);
  let cur = 0, d = todayOk ? td : addD(td, -1);
  while (ok(d)) { cur++; d = addD(d, -1); }
  let best = 0, run = 0, total = 0;
  for (let x = addD(td, -400); x <= td; x = addD(x, 1)) { if (ok(x)) { run++; total++; best = Math.max(best, run); } else run = 0; }
  return { cur, best, total, todayOk, todayMin: Math.floor((m[td] || 0) / 60), m, rv, ok };
}
function streakChip(){
  const k = streakInfo();
  return `<button class="stk${k.todayOk ? " lit" : ""}" data-act="streak" title="${k.todayOk ? "오늘도 채웠어요" : `오늘 순공 ${Math.max(0, STREAK_MIN - k.todayMin)}분 더 하거나 복습 1개 하면 이어져요`}"><span>🔥</span><b>${k.cur}</b><small>일</small></button>`;
}
function paintStreak(){
  const el = $(".stk"); if (el) el.outerHTML = streakChip();
  const k = streakInfo(), td = today();
  if (k.todayOk && LS.get("b6:stk-day", "") !== td) {
    LS.set("b6:stk-day", td);
    const ms = STREAK_MS.includes(k.cur);
    toast(ms ? `🔥 ${k.cur}일 연속 공부! 대단해요` : k.cur > 1 ? `🔥 ${k.cur}일째 이어가는 중` : "🔥 오늘 공부 완료! 내일도 이어 가요");
  }
  if (S.modal === "streak") openModal(streakHtml());
}
function streakHtml(){
  const k = streakInfo(), td = today(), W = 18, start = addD(monday(td), -7 * (W - 1));
  const cells = []; for (let w = 0; w < W; w++) for (let i = 0; i < 7; i++) { const d = addD(start, w * 7 + i), min = (k.m[d] || 0) / 60; cells.push(d > td ? `<i class="f"></i>` : `<i class="${k.ok(d) ? "on" : ""}" style="--h:${Math.min(1, min / 240).toFixed(2)}" title="${md(d)} · 순공 ${Math.round(min)}분${k.rv.has(d) ? " · 복습" : ""}"></i>`); }
  const next = STREAK_MS.find(x => x > k.cur);
  return `<h2>🔥 연속 공부</h2>
    <div class="stk-big"><div><b>${k.cur}</b><small>일 연속</small></div><div><b>${k.best}</b><small>최고 기록</small></div><div><b>${k.total}</b><small>최근 400일 중 공부한 날</small></div></div>
    <p class="note">${k.todayOk ? "오늘도 채웠어요 ✓" : `오늘 순공 <b>${k.todayMin}/${STREAK_MIN}분</b> — ${STREAK_MIN - k.todayMin}분 더 하거나 복습 1개를 하면 이어져요.`}${next ? ` 다음 목표: <b>${next}일</b> (${next - k.cur}일 남음)` : ""}</p>
    <div class="stk-cal" style="--w:${W}">${cells.join("")}</div>
    <p class="note">순공 25분 이상 또는 복습을 한 날에 불이 켜져요. 색이 진할수록 오래 공부한 날이에요.</p>
    <div class="row"><span></span><button class="btn primary" data-act="close">닫기</button></div>`;
}

// ---------- 데이터 백업 ----------
// 과목·목표·블럭·하루 기록·필기·복습·오답·교재 정보·교재 필기를 JSON 한 파일로. PDF 파일 자체는 크기 때문에 빠져요.
const BK_T = ["planner_subjects", "planner_goals", "planner_routines", "planner_days", "planner_blocks", "planner_recalls", "planner_wrongs", "planner_books", "planner_book_pages", "planner_week_reviews"];
const BK_KEY = { planner_days: "user_id,day", planner_week_reviews: "user_id,week" };
async function exportData(){
  toast("백업 파일을 만드는 중…");
  const out = { app: "inkday", v: 1, exported_at: new Date().toISOString(), tables: {} };
  try {
    if (S.local) { const db = LOCAL.db(); BK_T.forEach(t => { const k = t.replace("planner_", ""); if (db[k]) out.tables[t] = Object.values(db[k]); }); }
    else {
      await flush();
      for (const t of BK_T) {
        const rows = []; let off = 0;
        for (;;) { const { data, error } = await sb.from(t).select("*").range(off, off + 999); if (error) throw error; rows.push(...data); if (data.length < 1000) break; off += 1000; }
        out.tables[t] = rows;
      }
    }
  } catch (e) { toast("백업하지 못했어요: " + (e.message || e)); return; }
  const n = Object.values(out.tables).reduce((t, r) => t + r.length, 0);
  const a = document.createElement("a"), url = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  a.href = url; a.download = `inkday-backup-${today()}.json`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  LS.set("b6:lastbak", today());
  toast(`백업 완료 — ${n.toLocaleString()}개 항목`);
  if (S.modal === "settings") openModal(settingsHtml());
}
async function importData(file){
  if (!file) return;
  let J; try { J = JSON.parse(await file.text()); } catch (e) { toast("백업 파일을 읽지 못했어요"); return; }
  if (!J || J.app !== "inkday" || !J.tables) { toast("Inkday 백업 파일이 아니에요"); return; }
  const cnt = BK_T.map(t => [t, (J.tables[t] || []).length]).filter(([, n]) => n);
  const label = { planner_subjects: "과목", planner_goals: "목표", planner_routines: "반복 블럭", planner_days: "하루 기록", planner_blocks: "블럭", planner_recalls: "복습", planner_wrongs: "오답", planner_books: "교재", planner_book_pages: "교재 필기 쪽", planner_week_reviews: "주간 회고" };
  if (!confirm(`${(J.exported_at || "").slice(0, 10)} 백업을 불러올까요?\n\n${cnt.map(([t, n]) => `${label[t]} ${n}`).join(" · ")}\n\n지금 데이터는 지우지 않고 합쳐요. 같은 항목은 백업 내용으로 바뀌어요. (PDF 파일은 들어 있지 않아서, 교재는 열 때 PDF를 다시 연결해 주세요)`)) return;
  toast("불러오는 중…");
  try {
    if (S.local) {
      const db = LOCAL.db();
      BK_T.forEach(t => { const k = t.replace("planner_", ""); if (!J.tables[t] || t === "planner_week_reviews") return; db[k] = db[k] || {}; J.tables[t].forEach(r => { db[k][t === "planner_days" ? r.day : r.id] = r; }); });
      LS.set("b6:local", db);
    } else {
      const uid = S.user.id;
      for (const t of BK_T) {
        const rows = (J.tables[t] || []).map(r => ({ ...r, user_id: uid }));
        for (let i = 0; i < rows.length; i += 200) {
          const { error } = await sb.from(t).upsert(rows.slice(i, i + 200), { onConflict: BK_KEY[t] || "id" });
          if (error) throw new Error(`${label[t]}: ${error.message}`);
        }
      }
    }
  } catch (e) { toast("불러오다 멈췄어요: " + (e.message || e)); return; }
  toast("불러왔어요! 다시 여는 중…");
  setTimeout(() => location.reload(), 900);
}

// ---------- 오늘 화면: 요약 줄 + 필요할 때만 펼치는 카드 ----------
// 블럭(오늘 할 일)이 화면 위쪽에 오도록, 복습·시험·순공·시작 안내는 한 줄 요약으로 접어 두고 눌러서 펼쳐요.
// 펼침 상태는 기기에 기억해요. 처음엔 '시작 안내'와 '할 복습이 있을 때의 복습'만 펼쳐져 있어요.
const TD = ["start", "recall", "dday", "net"];
function tdOpen(k){
  const o = LS.get("b6:tdopen", {});
  if (k in o) return !!o[k];
  if (k === "start") return true;
  if (k === "recall") return recallDue().length > 0;
  return false;
}
function recallDue(){ const td = today(); return S.day !== td ? [] : S.recalls.filter(r => !r.done && r.due <= td && !(r.history || []).some(h => h.d === td)); }
function stripHtml(){
  const td = today(), isT = S.day === td, pills = [];
  const pill = (k, cls, html, title) => `<button class="tdp-p${cls ? " " + cls : ""}${tdOpen(k) ? " open" : ""}" data-tdo="${k}" title="${title || ""}">${html}<i>${tdOpen(k) ? "▴" : "▾"}</i></button>`;
  // 시작 체크리스트
  if (startClHtml()) { const it = clItems(), n = it.filter(x => x[4]).length; pills.push(pill("start", n < it.length ? "hot" : "", `🚀 <b>시작하기</b> ${n}/${it.length}`)); }
  // 복습
  if (isT) {
    const due = recallDue().length, doneT = S.recalls.filter(r => (r.history || []).some(h => h.d === td)).length, wd = S.wrongs.filter(w => w.status !== "done" && w.due && w.due <= td).length;
    pills.push(pill("recall", due ? "hot" : "", due ? `🔁 <b>복습 ${due}개</b>${wd ? ` · 오답 ${wd}` : ""}` : doneT ? `🔁 복습 끝 ✓${wd ? ` · 오답 ${wd}` : ""}` : `🔁 복습${wd ? ` · 오답 ${wd}` : ""}`));
  } else {
    const plan = S.recalls.filter(r => !r.done && r.due === S.day).length;
    if (plan) pills.push(pill("recall", "", `🔁 복습 예정 ${plan}`));
  }
  // 시험
  if (isT) {
    const ex = S.subjects.filter(x => x.active !== false && x.exam_date && dayDiff(td, x.exam_date) >= -1).sort((a, b) => a.exam_date < b.exam_date ? -1 : 1);
    if (ex.length) {
      const x = ex[0], D = ddayInfo(x), risk = D.st && (D.st[0] === "risk" || D.st[0] === "tight");
      pills.push(pill("dday", risk ? "warn" : "", `<b style="color:${esc(x.color)}">${ddTxt(D.left)}</b> ${esc(x.exam_name || x.name)}${D.remain ? ` · 오늘 ${D.todayU}/${D.need}${esc(x.unit_label || "쪽")}` : ""}${ex.length > 1 ? ` <small>+${ex.length - 1}</small>` : ""}`, D.st ? D.st[1] : ""));
    } else if (!S.subjects.length) pills.push(`<button class="tdp-p ghost" data-act="subjects">📚 시험 등록</button>`);
  }
  // 순공
  const N = netDay(S.day);
  if (N.gross) pills.push(pill("net", "", `⏱ 순공 <b>${fmtH(N.net / 60) || "0m"}</b>${N.seat ? ` · ${Math.round(N.net / N.seat * 100)}%` : ""}${(() => { const F = focRange(S.day, S.day); return F.n ? ` · ${focEmoji(F.avg)}` : ""; })()}`));
  // 도구
  const r = ritualState();
  const tools = [
    isT ? `<button class="chip${r.planned ? " on" : ""}" data-act="wiz-am">☀︎ 계획${r.planned ? " ✓" : ""}</button>` : "",
    isT ? `<button class="chip${r.reviewed ? " on" : ""}" data-act="wiz-pm">☾ 회고${r.reviewed ? " ✓" : ""}</button>` : "",
    `<button class="chip" data-act="quiz">✦ 퀴즈</button>`,
    `<button class="chip" data-act="subjects">📚 과목</button>`,
    `<button class="chip" data-act="routines">↻ 반복</button>`,
  ].join("");
  return `<div class="tds">${pills.join("")}<span class="tds-sep"></span>${tools}</div>`;
}
function panelsHtml(){
  return TD.filter(tdOpen).map(k => k === "start" ? `<div id="startcl">${startClHtml()}</div>`
    : k === "recall" ? `<div id="recall">${recallHtml()}</div>`
    : k === "dday" ? `<div id="dday">${ddayHtml()}</div>`
    : `<div id="netday">${netDayHtml()}</div>`).join("");
}
function paintStrip(){
  const el = $("#strip"); if (!el) return;
  if (el.contains(document.activeElement)) return;
  el.innerHTML = stripHtml();
}
function tdToggle(k, force){
  const o = LS.get("b6:tdopen", {}), on = force != null ? force : !tdOpen(k);
  o[k] = on; LS.set("b6:tdopen", o);
  const p = $("#tdp"); if (p) p.innerHTML = panelsHtml();
  paintStrip();
  const id = { start: "startcl", recall: "recall", dday: "dday", net: "netday" }[k], el = on && document.getElementById(id);
  if (el) { el.classList.add("tdp-in"); const r = el.getBoundingClientRect(); if (r.bottom > innerHeight - 40) el.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
  return el;
}

// ---------- 이벤트 ----------
const app = document.getElementById("app");
document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset.rvnote) { saveRevNote(t.dataset.rvnote, t.value); return; }
  if (t.dataset.pp && S.pp) {
    const k = S.pp, P = Ink.pens[k];
    if (t.dataset.pp === "z") { P.z = Number(t.value); Ink.setPen(k, {}); }
    else {
      const h = Number($('#penpanel [data-pp="h"]').value), l = Number($("#pp-l").value);
      $("#pp-l").style.setProperty("--h", h);
      P.c = hslHex(h, SAT[k], l); Ink.setPen(k, {});   // 끄는 동안엔 최근 색에 쌓지 않아요
    }
    refreshPP(); return;
  }
  if (t.dataset.s && t.dataset.sid) {
    const x = S.subjects.find(y => y.id === t.dataset.sid); if (!x) return;
    if (t.type === "date" || t.type === "color" || t.tagName === "SELECT") return;   // change에서 처리
    setSubj(x, t.dataset.s, t.value); return;
  }
  if (t.dataset.f === "units" && t.dataset.i != null) {
    const row = ensureBlock(S.day, Number(t.dataset.i)), n = Math.max(0, parseInt(t.value) || 0), old = Number(row.units) || 0;
    if (n === old) return;
    row.units = n; queue("planner_blocks", row); moveUnits(null, row.subject_id, n - old);
    const sj = subjOf(row), sm = t.closest(".units") && t.closest(".units").querySelector(".note");
    if (sj && sm) sm.textContent = `${sj.name} ${sj.done_units}/${sj.total_units}${sj.unit_label || "쪽"}`;
    paintDday(); return;
  }
  if (t.dataset.f && t.dataset.i != null) {
    const row = ensureBlock(S.day, Number(t.dataset.i));
    if (t.dataset.f === "goal_id" || t.dataset.f === "subject_id") return;
    row[t.dataset.f] = t.value;
    if (t.dataset.f === "keyword" && t.closest(".blk")) t.closest(".blk").classList.toggle("empty", !t.value.trim());
    queue("planner_blocks", row); return;
  }
  if (t.dataset.day) { const d = ensureDay(S.day); d[t.dataset.day] = t.value; queue("planner_days", d); return; }
  if (t.dataset.r && t.dataset.rid) {
    const r = S.routines.find(x => x.id === t.dataset.rid); if (!r) return;
    if (t.dataset.r === "slot") return;
    r[t.dataset.r] = t.value; queue("planner_routines", r); return;
  }
  if (t.dataset.g && t.dataset.gid) {
    const g = S.goals.find(x => x.id === t.dataset.gid); if (!g) return;
    if (t.dataset.g === "title") { g.title = t.value; queue("planner_goals", g); }
    if (t.dataset.g === "target") { g.target = t.value === "" ? null : Math.max(0, Math.min(42, parseInt(t.value) || 0)); queue("planner_goals", g); }
  }
});
document.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "bk-file") { addBookFile(t.files && t.files[0]); t.value = ""; return; }
  if (t.dataset.bksj) { const b = S.books.find(x => x.id === t.dataset.bksj); if (b) { b.subject_id = t.value || null; queue("planner_books", b); paint(); } return; }
  if (t.id === "rd-page") { rdGo(Number(t.value) || 1); t.blur(); return; }
  if (t.id === "bk-import") { importData(t.files && t.files[0]); t.value = ""; return; }
  if (t.id === "rd-relink") { relinkBook(t.files && t.files[0]); t.value = ""; return; }
  if (t.dataset.nt) { saveNotify({ [t.dataset.nt]: t.dataset.nt === "blk_lead" ? Number(t.value) : t.value }); return; }
  if (t.dataset.pp && S.pp) { if (t.dataset.pp !== "z") Ink.setPen(S.pp, { c: Ink.pens[S.pp].c }); return; }
  if (t.dataset.s && t.dataset.sid && (t.type === "date" || t.type === "color" || t.tagName === "SELECT")) { const x = S.subjects.find(y => y.id === t.dataset.sid); if (x) setSubj(x, t.dataset.s, t.value); return; }
  if (t.dataset.f === "subject_id") { const row = ensureBlock(S.day, Number(t.dataset.i)), nv = t.value || null; moveUnits(row.subject_id, nv, Number(row.units) || 0); row.subject_id = nv; queue("planner_blocks", row); paintBlocks(); paintDday(); return; }
  if (t.dataset.f === "goal_id") { const row = ensureBlock(S.day, Number(t.dataset.i)); row.goal_id = t.value || null; queue("planner_blocks", row); paintBlocks(); return; }
  if (t.dataset.r === "slot") { const r = S.routines.find(x => x.id === t.dataset.rid); if (r) { r.slot = Number(t.value); queue("planner_routines", r); } return; }
  if (t.dataset.g === "parent_id") { const g = S.goals.find(x => x.id === t.dataset.gid); if (g) { g.parent_id = t.value || null; queue("planner_goals", g); paint(); } return; }
  if (t.dataset.g === "target") paintSoft();
});
document.addEventListener("keydown", e => {
  if (e.target.id === "qa" && e.key === "Enter" && !e.isComposing) { e.preventDefault(); quickAdd(e.target.value); e.target.value = ""; }
  if (e.target.classList.contains("kw") && e.key === "Enter" && !e.isComposing) { e.preventDefault(); const n = e.target.closest(".blk").querySelector(".dt"); n && n.focus(); }
});
document.addEventListener("submit", async e => {
  e.preventDefault();
  if (e.target.id === "rd-find") { const q = $("#rd-q"); q && q.blur(); rdFind(q ? q.value : ""); return; }
  if (e.target.id === "login") {
    const btn = e.target.querySelector("button"); btn.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: $("#em").value.trim(), password: $("#pw").value });
    btn.disabled = false; if (error) toast("로그인 실패: " + error.message);
    return;
  }
  if (e.target.id === "qz-short") { answerQuiz(e.target.querySelector("input").value.trim()); return; }
  if (e.target.id === "qz-text") {
    const v = e.target.querySelector("textarea").value.trim(); if (v.length < 30) { toast("30자 이상 붙여넣어 주세요"); return; }
    makeQuiz({ kind: "text", text: v, sj: ($("#qz-sj") || {}).value || null }, S.qzN || 5); return;
  }
  if (e.target.id === "rc-add") {
    const inp = e.target.querySelector("input"), v = inp.value.trim(); if (!v) return;
    const sjs = $("#rc-sj");
    addRecall({ title: v, subject_id: sjs && sjs.value || null, src_day: S.day });
    inp.value = ""; inp.blur(); paintRecall(); toast(`내일(${md(addD(S.day, 1))})부터 복습해요`);
    return;
  }
  if (e.target.id === "sj-add") {
    const v = e.target.querySelector("input").value.trim(); if (!v) return;
    addSubject({ name: v });
    openModal(subjectsHtml()); const i = $("#sj-add input"); i && i.focus();
    return;
  }
  if (e.target.id === "rt-add") {
    const v = e.target.querySelector("input").value.trim(); if (!v) return;
    addRoutine({ keyword: v, slot: Number($("#rt-slot").value), dows: PRESETS[$("#rt-pre").value] });
    openModal(routinesHtml()); const i = $("#rt-add input"); i && i.focus();
    if (seedDay(S.day)) paintBlocks();
    return;
  }
  const f = e.target.closest(".addg"); if (f) { const i = f.querySelector("input"); addGoal(f.dataset.add, f.dataset.period, i.value); }
});
document.addEventListener("click", e => {
  const t = e.target.closest("button, a"); if (!t) return;
  const A = t.dataset;
  if (A.go) { e.preventDefault(); go(A.go); return; }
  if (A.gomonth) { location.hash = `#/month?d=${A.gomonth}`; return; }
  if (A.goweek) { location.hash = `#/week?d=${A.goweek}`; return; }
  if (A.ink) {
    const k = A.ink;
    if (k === "eraser" || k === "lasso") { Ink.setTool({ kind: k }); closePP(); if (k === "lasso" && !Ink.mode && !S.lassoTip) { S.lassoTip = 1; toast("펜슬로 감싸서 고르세요 · 손가락은 ✍︎ 필기 모드를 켜면 돼요"); } return; }
    if (Ink.tool.kind === k) { S.pp === k ? closePP() : openPP(k); return; }
    Ink.setTool({ kind: k }); if (S.pp) openPP(k); return;
  }
  if (A.pc) { const k = S.pp || (Ink.tool.kind === "hl" ? "hl" : "pen"); Ink.setPen(k, { c: A.pc }); refreshPP(true); return; }
  if (A.pb) { Ink.setPen("pen", { b: A.pb }); refreshPP(true); return; }
  if (A.ppk) { Ink.setTool({ kind: A.ppk }); openPP(A.ppk); return; }
  if (A.tag) { const row = ensureBlock(S.day, Number(A.i)); row.tag = A.tag; queue("planner_blocks", row); paintBlocks(); return; }
  if (A.st) { setStatus(Number(A.i), A.st); return; }
  if (A.tmr) { timerClick(A); return; }
  if (A.qa != null && S.quiz) { answerQuiz(A.qa); return; }
  if (A.qself != null && S.quiz) { if (A.qself === "skip") { S.quiz.pend = ""; answerQuiz("", false); } else answerQuiz(S.quiz.pend, A.qself === "1"); return; }
  if (A.qzn) { S.qzN = Number(A.qzn); openQuiz(); return; }
  if (A.onbt) { onbRead(); S.onb.tmode = A.onbt; openOnb(); return; }
  if (A.onbp) { onbRead(); S.onb.plen = A.onbp; openOnb(); return; }
  if (A.onbdel) { onbRead(); S.onb.sj.splice(Number(A.onbdel), 1); openOnb(); return; }
  if (A.cl) { clGo(A.cl); return; }
  if (A.tdo) { tdToggle(A.tdo); return; }
  if (A.qzn2) { S.qzN = Number(A.qzn2); $$("[data-qzn2]").forEach(x => x.classList.toggle("on", x.dataset.qzn2 === A.qzn2)); return; }
  if (A.pdfq) { closeModal(); pdfQuiz(Number(A.pdfq)); return; }
  if (A.rdtab) { S.rdTab = A.rdtab; paintSide(); if (A.rdtab === "find") { const q = $("#rd-q"); q && q.focus(); } return; }
  if (A.rdgo) { rdGo(Number(A.rdgo)); if (innerWidth < 900) { S.rdSide = false; paintSide(); } return; }
  if (A.bmdel) { toggleMark(Number(A.bmdel)); return; }
  if (A.bmedit) { const b = S.books.find(x => x.id === S.bookId), m = b && (b.bookmarks || []).find(x => x.p === Number(A.bmedit)); if (!m) return; const v = prompt(`p.${m.p} 책갈피 메모`, m.t || ""); if (v != null) { m.t = v.trim().slice(0, 60); queue("planner_books", b); paintSide(); } return; }
  if (A.bkdel) { delBook(A.bkdel); return; }
  if (A.bkren) { const b = S.books.find(x => x.id === A.bkren); if (!b) return; const v = prompt("교재 이름", b.title); if (v && v.trim()) { b.title = v.trim().slice(0, 80); queue("planner_books", b); paint(); } return; }
  if (A.qzsrc) { makeQuiz({ kind: A.qzsrc, i: A.i === "" ? null : Number(A.i) }, S.qzN || 5); return; }
  if (A.qzf) { S.quiz.f = A.qzf; openQuiz(); return; }
  if (A.wdel) { const w = S.wrongs.find(x => x.id === A.wdel); if (w && confirm("이 오답을 지울까요?")) delWrong(w.id).then(() => { openQuiz(); paintRecall(); }); return; }
  if (A.wdone || A.wopen) { const w = S.wrongs.find(x => x.id === (A.wdone || A.wopen)); if (!w) return; w.status = A.wdone ? "done" : "open"; if (A.wopen) { w.streak = 0; w.due = today(); } queue("planner_wrongs", w); openQuiz(); paintRecall(); return; }
  if (A.rate) {
    if (A.rate === "skip") { S.rate = null; paintRate(); return; }
    setRate(A.id, A.s, Number(A.rate)); return;
  }
  if (A.dist) {
    if (A.dist === "cancel") { S.distPick = false; paintFocus(); return; }
    const b = findById(A.id); if (!b) return;
    if (A.dist === "end") stopDist(b);
    else if (A.dist === "pick") { S.distPick = true; S.focus = true; S.focusId = b.id; paintFocus(); }
    else startDist(b, A.dist);
    return;
  }
  if (A.smooth != null) { Ink.setSmooth(Number(A.smooth)); openModal(settingsHtml()); return; }
  if (A.rvgoal) { addGoal("week", A.mon, A.rvgoal); toast(`다음 주 목표에 '${A.rvgoal}'를 넣었어요`); if (S.modal === "review") { openModal(weekRevHtml(addD(A.mon, -7))); $(".mbox").classList.add("wz"); } return; }
  if (A.nk) { const v = !(S.notify || NDEF)[A.nk]; saveNotify({ [A.nk]: v }); openModal(notifyHtml()); return; }
  if (A.tmode) { LS.set("b6:tmode", A.tmode); openModal(settingsHtml()); return; }
  if (A.plen) { setPlen(A.plen, A.id); return; }
  if (A.place) { placeInbox(A.place); repaintWiz(); return; }
  if (A.unbox) { const d = ensureDay(S.day); d.inbox = (d.inbox || []).filter(x => x.id !== A.unbox); queue("planner_days", d); patchDay(); repaintWiz(); return; }
  if (A.mood) { const d = ensureDay(S.day); d.mood = d.mood === Number(A.mood) ? null : Number(A.mood); queue("planner_days", d); patchDay(); $$("#modal [data-mood]").forEach(b => b.classList.toggle("on", Number(b.dataset.mood) === d.mood)); return; }
  if (A.wy || A.wtag || A.wcore || A.wst || ["wiz-next", "wiz-back", "wiz-done"].includes(A.act)) { wizAction(A, t); return; }
  if (A.rc) {
    const r = S.recalls.find(y => y.id === A.id); if (!r) return;
    if (A.rc === "del") { if (!confirm(`'${r.title}' 복습을 지울까요?`)) return; delRecall(r.id).then(() => { paintRecall(); paintBlocks(); }); return; }
    if (A.rc === "undo") undoRate(r);
    else { rateRecall(r, A.rc); if (r.done) toast(`'${r.title}' 60일 복습까지 끝! 졸업이에요 🎓`); }
    paintRecall(); paintBlocks(); return;
  }
  if (A.sact) {
    const x = S.subjects.find(y => y.id === A.sid); if (!x) return;
    if (A.sact === "del") { if (!confirm(`'${x.name || "과목"}'을 지울까요? (블럭에 붙은 과목 표시만 사라지고 블럭은 그대로 있어요)`)) return; delSubject(x.id).then(() => { openModal(subjectsHtml()); paintDday(); }); return; }
    if (A.sact === "toggle") { x.active = x.active === false; queue("planner_subjects", x); openModal(subjectsHtml()); paintDday(); }
    return;
  }
  if (A.ract || A.rdow || A.rtag) {
    const r = S.routines.find(x => x.id === A.rid); if (!r) return;
    if (A.ract === "del") { if (!confirm(`'${r.keyword || "반복 블럭"}'을 지울까요? (이미 들어간 블럭은 그대로 있어요)`)) return; delRoutine(r.id).then(() => openModal(routinesHtml())); return; }
    if (A.ract === "toggle") r.active = !r.active;
    if (A.rdow) { const n = Number(A.rdow), set = new Set(r.dows || []); set.has(n) ? set.delete(n) : set.add(n); r.dows = [...set].sort(); }
    if (A.rtag) r.tag = A.rtag;
    queue("planner_routines", r); openModal(routinesHtml()); return;
  }
  if (A.gdone) { const g = S.goals.find(x => x.id === A.gdone); if (g) { g.done = !g.done; queue("planner_goals", g); paint(); } return; }
  if (A.gdel) { const g = S.goals.find(x => x.id === A.gdel); if (g && confirm(`'${g.title}' 목표를 지울까요?`)) delGoal(g.id).then(paint); return; }
  if (A.month) { S.goalMonth = A.month; loadMonth(A.month).catch(() => {}).then(paint); return; }
  if (A.year) { S.goalYear = Number(A.year); S.goalMonth = null; paint(); return; }
  if (A.theme) { setTheme(A.theme); paint(); if (S.modal === "settings") openModal(settingsHtml()); return; }
  switch (A.act) {
    case "theme": setTheme(document.documentElement.dataset.theme === "dark" ? "paper" : "dark"); paint(); break;
    case "inkmode": Ink.setMode(!Ink.mode); if (S.modal === "settings") openModal(settingsHtml()); break;
    case "shield": setShield(!Ink.shield); openModal(settingsHtml()); break;
    case "penpanel": { const k = Ink.tool.kind === "hl" ? "hl" : "pen"; if (S.pp) closePP(); else { if (Ink.tool.kind === "eraser") Ink.setTool({ kind: "pen" }); openPP(k); } break; }
    case "pp-x": closePP(); break;
    case "rev-ask": S.revOpenAfter = A.mon; askWeek(A.mon); break;
    case "rev-open": S.modal = "review"; openModal(weekRevHtml(A.mon)); $(".mbox").classList.add("wz"); break;
    case "notify": openNotify(); break;
    case "n-on": enablePush().then(() => S.modal === "notify" && openModal(notifyHtml())); break;
    case "n-off": disablePush().then(() => S.modal === "notify" && openModal(notifyHtml())); break;
    case "n-test": testPush(); break;
    case "addpage": { const s = $('.sheet[data-ink="note"]'); if (s && s._ink) { s._ink.addPage(); toast(`${s._ink.pages()}페이지를 열었어요`); } break; }
    case "rmpage": { const s = $('.sheet[data-ink="note"]'); if (s && s._ink) s._ink.removePage(); break; }
    case "inkhide": Ink.setHidden(!Ink.hidden); break;
    case "inkpanel": S.inkPanel = !S.inkPanel; if (S.inkPanel && !Ink.mode) Ink.setMode(true); else if (!S.inkPanel) Ink.setMode(false); paint(); break;
    case "undo": Ink.undo(); break;
    case "clear": {
      const i = Number(A.i), row = (S.blocks[S.day] || [])[i]; if (!row) break;
      if (!confirm(`${SLOTS[i]} 블럭을 비울까요? (글자·필기·회고 모두)`)) break;
      moveUnits(row.subject_id, null, Number(row.units) || 0);
      Object.assign(row, { keyword: "", detail: "", time_hint: "", tag: "normal", status: "todo", goal_id: null, check_note: "", act_note: "", moved_to: null, sessions: [], subject_id: null, units: 0, distractions: [] });
      const sh = t.closest(".blk").querySelector(".sheet"); if (sh && sh._ink) sh._ink.clear(); else row.ink = { v: 1, ar: BLOCK_AR, strokes: [] };
      queue("planner_blocks", row); paintBlocks(); toast("비웠어요 · 필기는 ↶로 되돌릴 수 있어요"); break;
    }
    case "redo": Ink.redo(); break;
    case "toggle": { const i = Number(A.i); S.open.has(i) ? S.open.delete(i) : S.open.add(i); t.closest(".blk").classList.toggle("open"); break; }
    case "note": S.noteOpen = !S.noteOpen; LS.set("b6:noteOpen", S.noteOpen); paint(); break;
    case "settings": S.modal = "settings"; openModal(settingsHtml()); break;
    case "coach": if (S.modal === "wiz") S.wizBack = S.wiz; S.modal = "coach"; openModal(coachHtml()); setTimeout(() => $("#coach-in") && $("#coach-in").focus(), 50); break;
    case "askcoach": { const v = $("#coach-in").value.trim(); if (!v) { toast("할 일을 적어 주세요"); return; } S.coach = null; askCoach(v); break; }
    case "applyall": if (confirm("완료한 블럭을 빼고 오늘 블럭을 AI 배분으로 바꿀까요?")) applyCoach(true); break;
    case "applyempty": applyCoach(false); break;
    case "close": { const was = S.modal; closeModal(); if (was === "onb") { LS.set("b6:onb", 1); S.onb = null; } else if (S.onb) { openOnb(); break; } if (was === "wiz" || was === "routines" || was === "subjects" || was === "onb") paint(); break; }
    case "focus": S.focus = true; S.focusId = A.id; paintFocus(); break;
    case "focus-x": S.focus = false; paintFocus(); break;
    case "brk-x": S.brk = null; refreshHud(); paintFocus(); tick(true); break;
    case "routines": S.modal = "routines"; openModal(routinesHtml()); break;
    case "subjects": S.modal = "subjects"; openModal(subjectsHtml()); break;
    case "onb": closeModal(); S.onb = onbNew(); openOnb(); break;
    case "onb-next": { onbRead(); const O = S.onb; if (A.skip && O.step === 1) O.sj = [{ name: "", exam: "", date: "", total: "", unit: "쪽" }]; if (A.skip && O.step === 3) O.kw = "";
      if (O.step === 3 && !A.skip && !O.kw.trim()) { toast("무엇을 할지 짧게 적어 주세요 (또는 건너뛰기)"); $("#onb-kw") && $("#onb-kw").focus(); break; }
      O.step = Math.min(ONB_N - 1, O.step + 1); openOnb(); break; }
    case "onb-prev": onbRead(); S.onb.step = Math.max(0, S.onb.step - 1); openOnb(); break;
    case "onb-skip": LS.set("b6:onb", 1); S.onb = null; closeModal(); paint(); toast("오늘 화면의 시작 체크리스트로 천천히 둘러봐요"); break;
    case "onb-addsj": onbRead(); S.onb.sj.push({ name: "", exam: "", date: "", total: "", unit: "쪽" }); openOnb(); break;
    case "onb-done": onbRead(); onbFinish(); break;
    case "cl-off": LS.set("b6:cl-off", 1); paintStart(); toast("설정 → 처음 시작 안내에서 다시 켤 수 있어요"); break;
    case "cl-toggle": LS.set("b6:cl-off", LS.get("b6:cl-off", 0) ? 0 : 1); LS.set("b6:onb", 1); openModal(settingsHtml()); paintStart(); break;
    case "rd-zoom": { S.bookZoom = Math.max(1, Math.min(2.5, Math.round(((S.bookZoom || 1) + Number(A.z) * 0.25) * 100) / 100)); const box = $("#rd-pages"); if (box) { const cur = S.reader && S.reader.cur; box.style.setProperty("--zw", S.bookZoom); $$(".pg", box).forEach(el => { el._w = 0; }); S.reader && S.reader.io && $$(".pg", box).forEach(el => { S.reader.io.unobserve(el); S.reader.io.observe(el); }); if (cur) rdGo(cur); } break; }
    case "pdf-quiz": { S.modal = "pdfq"; openModal(`<h2>✦ 교재로 AI 퀴즈</h2><p class="note">지금 보는 쪽의 글자와 필기(밑줄·메모 포함)를 AI가 읽고 문제를 내요.</p><div class="qz-cnt"><span>문제 수</span>${[5, 10].map(n => `<button class="chip${(S.qzN || 5) === n ? " on" : ""}" data-qzn2="${n}">${n}문제</button>`).join("")}</div><div class="pdfq"><button class="btn ai" data-pdfq="1">이 쪽 (p.${S.reader ? S.reader.cur : 1})</button><button class="btn" data-pdfq="2">이 쪽 + 다음 쪽</button><button class="btn" data-pdfq="3">3쪽 (p.${S.reader ? S.reader.cur : 1}~)</button></div><div class="row"><span></span><button class="btn" data-act="close">닫기</button></div>`); break; }
    case "rd-side": S.rdSide = !S.rdSide; { const t = $('[data-act="rd-side"].ib'); t && t.classList.toggle("on", S.rdSide); } paintSide(); break;
    case "rd-mark": toggleMark(); break;
    case "streak": S.modal = "streak"; openModal(streakHtml()); break;
    case "export": exportData(); break;
    case "pdf-recall": {
      const R = S.reader, b = R && S.books.find(x => x.id === R.id); if (!b) break;
      const title = `${b.title} p.${R.cur}`;
      if (S.recalls.some(r => !r.done && r.title === title)) { toast("이미 복습에 넣은 쪽이에요"); break; }
      addRecall({ title, note: "📖 교재", subject_id: b.subject_id || null, src_day: today() });
      toast(`p.${R.cur}을 내일부터 복습해요 · 이후 간격은 기억 정도에 맞춰요`); break;
    }
    case "quiz": if (!S.quiz || S.quiz.st === "notes" || (S.quiz.st === "run" && S.quiz.i >= S.quiz.qs.length)) S.quiz = { st: "pick" }; openQuiz(); break;
    case "quiz-blk": { const i = Number(A.i); S.quiz = { st: "pick" }; makeQuiz({ kind: "blk", i }, S.qzN || 5); break; }
    case "qz-next": S.quiz.i++; openQuiz(); break;
    case "qz-notes": S.quiz = { st: "notes", f: "open", back: S.quiz && S.quiz.st !== "notes" ? S.quiz : null }; openQuiz(); break;
    case "qz-back": S.quiz = S.quiz && S.quiz.back && S.quiz.back.st === "run" && S.quiz.back.i < S.quiz.back.qs.length ? S.quiz.back : { st: "pick" }; openQuiz(); break;
    case "qz-retry": startRetry(); break;
    case "qz-again": { const src = S.quiz.src; makeQuiz(src.kind === "text" || src.kind === "pdf" ? src : { kind: src.kind, i: src.i, text: src.text, sj: src.sj }, S.quiz.count || 5); break; }
    case "recall": {
      const b = (S.blocks[S.day] || [])[Number(A.i)]; if (!b || !b.keyword.trim()) break;
      const r = recallOf(b);
      if (r) { if (confirm(`'${r.title}' 복습을 그만할까요?`)) delRecall(r.id).then(() => { paintRecall(); paintBlocks(); }); break; }
      addRecall({ title: b.keyword.trim(), note: (b.detail || "").trim().slice(0, 200), subject_id: b.subject_id || null, block_id: b.id, src_day: S.day });
      toast(`'${b.keyword.trim()}'을 ${md(addD(S.day, 1))}부터 복습해요 · 이후 간격은 기억 정도에 맞춰요`);
      paintRecall(); paintBlocks(); break;
    }
    case "tpl-save": saveTemplate(); break;
    case "wiz-am": openWiz("am"); break;
    case "wiz-pm": openWiz("pm"); break;
    case "local": S.local = true; LS.set("b6:mode", "local"); start(); break;
    case "logout": closeModal(); if (S.local) { S.local = false; LS.set("b6:mode", ""); paint(); } else sb.auth.signOut(); break;
  }
});
document.addEventListener("keydown", e => {
  const typing = e.target.matches && e.target.matches("input,textarea,select");
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing && S.view === "day") { e.preventDefault(); e.shiftKey ? Ink.redo() : Ink.undo(); }
  if (e.key === "Escape" && S.focus && !S.modal) { S.focus = false; paintFocus(); return; }
  if (e.key === "Escape" && S.modal) { const was = S.modal; closeModal(); if (was === "wiz" || was === "routines" || was === "subjects") paint(); }
});

// 드래그 앤 드롭으로 블럭 순서 바꾸기 (맥)
let dragFrom = null;
app.addEventListener("dragstart", e => { const g = e.target.closest && e.target.closest(".grip"); if (!g) return; const card = g.closest(".blk"); dragFrom = Number(card.dataset.slot); card.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(dragFrom)); e.dataTransfer.setDragImage(card, 24, 20); });
app.addEventListener("dragover", e => { if (dragFrom == null) return; const c = e.target.closest(".blk"); if (!c) return; e.preventDefault(); $$(".blk.over").forEach(x => x !== c && x.classList.remove("over")); c.classList.add("over"); });
app.addEventListener("drop", e => { if (dragFrom == null) return; const c = e.target.closest(".blk"); if (!c) return; e.preventDefault(); const to = Number(c.dataset.slot), from = dragFrom; dragFrom = null; reorder(from, to); });
app.addEventListener("dragend", () => { dragFrom = null; $$(".blk.dragging,.blk.over").forEach(x => x.classList.remove("dragging", "over")); });

// ---------- 라우팅 ----------
function go(d){ location.hash = S.view === "week" ? `#/week?d=${d}` : `#/?d=${d}`; }
async function route(){
  const h = location.hash.slice(1) || "/", [path, qs] = h.split("?"), q = new URLSearchParams(qs || "");
  S.view = path.startsWith("/week") ? "week" : path.startsWith("/month") ? "month" : path.startsWith("/goals") ? "goals" : path.startsWith("/books") ? "books" : "day";
  const nb = S.view === "books" ? q.get("id") : null;
  if (S.reader && S.reader.id !== nb) closeReader();
  S.bookId = nb; S.bookGo = Number(q.get("p")) || null;
  if (S.view === "books") { S.inkPanel = false; paint(); return; }
  if (q.get("d") && /^\d{4}-\d{2}-\d{2}$/.test(q.get("d"))) S.day = q.get("d");
  else if (S.view === "day" && path === "/") S.day = today();
  S.autoDay = S.view === "day" && !q.get("d");
  S.inkPanel = false;
  if (S.user || S.local) {
    paint();
    try { await loadAround(S.day); } catch (e) { toast("불러오지 못했어요: " + e.message); }
    seedVisible();
    if (S.view === "week") await loadReview(monday(S.day)).catch(() => {});
    if (S.view === "month") { const f = S.day.slice(0, 8) + "01"; await Promise.all([loadMonth(S.day.slice(0, 7)), loadMonth(addD(f, -7).slice(0, 7)), loadMonth(addD(f, 41).slice(0, 7))]).catch(() => {}); }
  }
  paint();
  if (S.view === "day") scrollTo(0, 0);
  const wz = q.get("wiz");   // 알림에서 열면 바로 아침 계획 / 저녁 회고
  if ((wz === "am" || wz === "pm") && (S.user || S.local)) { history.replaceState(null, "", `#/?d=${S.day}`); openWiz(wz); }
}
addEventListener("hashchange", route);
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (document.body.dataset.layout !== layout() && !(document.activeElement && document.activeElement.matches("input,textarea"))) paint(); }, 200); });

// 다시 돌아오면 최신으로 (실시간 연결이 끊겼을 때 대비)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  rollDay();
  if (!S.user || S.local) return;
  flush(); refreshAll();
});
// 자정이 지나면 '오늘' 화면을 다음 날로 (날짜를 직접 고른 경우는 그대로)
function rollDay(){ if (S.autoDay && S.view === "day" && S.day !== today()) { S.day = today(); route(); } }
setInterval(rollDay, 60000);

function seedVisible(){
  if (S.view === "week") { const mon = monday(S.day); for (let i = 0; i < 7; i++) seedDay(addD(mon, i)); }
  else if (S.view === "day") seedDay(S.day);
}
// ---------- 시작 ----------
async function start(){
  S.ready = true;
  if (S.local) { S.user = null; await Promise.all([loadGoals(), loadRoutines(), loadSubjects(), loadRecalls(), loadWrongs(), loadBooks(), loadStreak()]); await route(); maybeOnb(); return; }
  await Promise.all([loadGoals().catch(() => {}), loadRoutines().catch(() => {}), loadSubjects().catch(() => {}), loadRecalls().catch(() => {}), loadWrongs().catch(() => {}), loadBooks().catch(() => {}), loadStreak().catch(() => {}), flush()]);
  subscribe();
  await route();
  maybeOnb();
}
(async () => {
  initShield();
  if ("ontouchstart" in window && innerWidth < 760) Ink.setMode(false);
  if (!sb || LS.get("b6:mode", "") === "local") { S.local = true; start(); return; }
  const { data } = await sb.auth.getSession();
  S.user = data.session ? data.session.user : null;
  if (S.user) start(); else { S.ready = true; paint(); }
  sb.auth.onAuthStateChange((ev, session) => {
    const u = session ? session.user : null;
    if (ev === "SIGNED_IN" && u && (!S.user || S.user.id !== u.id)) { S.user = u; S.local = false; LS.set("b6:mode", ""); S.months.clear(); S.blocks = {}; S.days = {}; start(); }
    if (ev === "SIGNED_OUT") { S.user = null; if (channel) { sb.removeChannel(channel); channel = null; } S.blocks = {}; S.days = {}; S.goals = []; S.routines = []; S.months.clear(); paint(); }
  });
})();
paint();

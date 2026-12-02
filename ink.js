// Block 6 필기 엔진
// - 텍스트 입력 위에 투명 SVG 필기 레이어를 겹쳐요.
// - 애플펜슬(pointerType "pen")은 언제나 필기, 손가락은 스크롤(손바닥 무시), 마우스·손가락은 "필기 모드"일 때만.
// - 좌표는 필기면 가로·세로 0~1로 정규화해 저장 → 어느 기기에서든 같은 위치·비율로 그려져요.
import { getStroke } from "./vendor/perfect-freehand.mjs";

const R = 1000;                        // 그릴 때 쓰는 기준 폭 (viewBox)
const PENS = { pen: { w: 0.0042 }, hl: { w: 0.022 } };
// 손글씨 보정 강도: 0 끄기(펜 끝 그대로) · 1 약하게(기본) · 2 강하게(예전 값)
const SMOOTH = [
  { smoothing: 0.35, streamline: 0.04, thinning: 0.5, eps: 0 },
  { smoothing: 0.5, streamline: 0.16, thinning: 0.55, eps: 0.0003 },
  { smoothing: 0.55, streamline: 0.42, thinning: 0.62, eps: 0.0011 },
];
// 펜 종류 (획마다 b로 저장 → 어느 기기에서든 같은 촉감으로 보여요)
// k: 굵기 배율 · thin: 필압에 따른 굵기 변화 · ts/te: 시작/끝 가늘어짐(굵기의 몇 배 길이)
export const BRUSHES = {
  ball:     { name: "볼펜",   icon: "🖊︎", k: 1,    thin: 0.08, ts: 0,   te: 0.4 },
  fountain: { name: "만년필", icon: "✒︎", k: 1.4,  thin: 0.85, ts: 0.5, te: 4 },
  brush:    { name: "붓",     icon: "🖌︎", k: 2.4,  thin: 0.92, ts: 5,   te: 7, ease: t => Math.sin(t * Math.PI / 2) },
  pencil:   { name: "연필",   icon: "✏︎", k: 0.8,  thin: 0.25, ts: 0.5, te: 1.2 },
};
// 색: 토큰(k b r y m p — 테마에 맞춰 바뀜) 또는 #rrggbb
export const TOKEN_HEX = { k: "#1d1d1f", b: "#1f5fd1", r: "#d3302f", y: "#ffd21f", m: "#39d9ae", p: "#ff6fae" };
const HEX = /^#[0-9a-f]{6}$/i;
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = h => { const [r, g, b] = hexRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const mixHex = (a, b, t) => "#" + hexRgb(a).map((v, i) => Math.round(v + (hexRgb(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
// 다크 모드에서 아주 어두운 색은 밝혀서 보여줘요 (저장값은 그대로)
export function fillOf(c){
  if (!HEX.test(c || "")) return "";
  return document.documentElement.dataset.theme === "dark" && lum(c) < 0.06 ? mixHex(c, "#ffffff", 0.55) : c;
}
export const colorCss = (c, kind) => HEX.test(c || "") ? c : TOKEN_HEX[c] ? `var(--${["y", "m", "p"].includes(c) ? "hl" : "ink"}-${c})` : "var(--ink-k)";
const clsOf = s => `${s.t === "hl" ? "hl" : "pen"}${s.b === "pencil" ? " pencil" : ""}${HEX.test(s.c || "") ? "" : ` c-${s.c}`}`;
export function strokeSvg(s, ar){ const f = fillOf(s.c); return `<path data-id="${s.id}" class="${clsOf(s)}"${f ? ` style="fill:${f}"` : ""} d="${pathOf(s, ar)}"/>`; }
const rid = () => Math.random().toString(36).slice(2, 10);
const r4 = n => Math.round(n * 10000) / 10000;

export const Ink = {
  shield: false,
  smooth: (() => { try { const v = localStorage.getItem("b6:smooth"); return v == null ? 1 : Math.max(0, Math.min(2, Number(v) || 0)); } catch (e) { return 1; } })(),
  setSmooth(v) { this.smooth = v; try { localStorage.setItem("b6:smooth", String(v)); } catch (e) {} this.emit(); },
  tool: { kind: "pen" },   // kind: pen | hl | eraser | lasso
  // 도구별 설정: b 펜 종류 · c 색(토큰 또는 #hex) · z 굵기 배율 · recent 최근 색
  pens: (() => { const d = { pen: { b: "ball", c: "k", z: 1, recent: ["k", "b", "r"] }, hl: { c: "y", z: 1, recent: ["y", "m", "p"] } };
    try { const v = JSON.parse(localStorage.getItem("b6:pens") || "null"); if (v && v.pen && v.hl) return { pen: { ...d.pen, ...v.pen }, hl: { ...d.hl, ...v.hl } }; } catch (e) {} return d; })(),
  setPen(kind, patch) {
    const P = this.pens[kind]; Object.assign(P, patch);
    if (patch.c) P.recent = [patch.c, ...P.recent.filter(x => x !== patch.c)].slice(0, 5);
    try { localStorage.setItem("b6:pens", JSON.stringify(this.pens)); } catch (e) {}
    this.tool.kind = kind; this.emit();
  },
  mode: false,          // 마우스·손가락으로도 필기
  hidden: false,
  last: null,           // 마지막으로 쓴 필기면 (실행 취소 대상)
  hist: new Map(),      // key → { undo: [], redo: [] }
  penAt: 0,             // 펜을 마지막으로 쓴 시각 (손바닥 무시용)
  listeners: new Set(),
  on(fn) { this.listeners.add(fn); },
  emit() { this.listeners.forEach(f => f()); },
  setTool(t) { Object.assign(this.tool, t); this.emit(); },
  setMode(v) { this.mode = v; document.body.classList.toggle("inking", v); this.emit(); },
  setHidden(v) { this.hidden = v; document.body.classList.toggle("ink-hidden", v); this.emit(); },
  canUndo() { const h = this.last && this.hist.get(this.last.key); return !!(h && h.undo.length); },
  canRedo() { const h = this.last && this.hist.get(this.last.key); return !!(h && h.redo.length); },
  undo() { this.last && this.last.undo(); },
  redo() { this.last && this.last.redo(); },
};

// 아이패드 손글씨 입력(Scribble) 막기
// 펜슬로 입력칸 위에 쓰면 iPadOS가 가로채서 글자로 바꿔요(다크 모드에선 흰 잉크로 보임).
// 필기면 안의 입력칸을 터치 대상에서 빼면(pointer-events:none) Scribble이 입력칸을 찾지 못해요.
// 손가락·마우스로 탭하면 그 자리의 입력칸에 직접 포커스를 넘겨 줘요.
const iPadLike = () => navigator.maxTouchPoints > 1 && /iPad|Macintosh/.test(navigator.userAgent);
export function setShield(on){
  Ink.shield = on; document.body.classList.toggle("pen-shield", on);
  try { localStorage.setItem("b6:shield", on ? "1" : "0"); } catch (e) {}
}
export function initShield(){
  let v = null; try { v = localStorage.getItem("b6:shield"); } catch (e) {}
  setShield(v === "1" || (v == null && iPadLike()));
  // 처음 보는 기기라도 펜슬이 한 번 닿으면 켜요 (사용자가 직접 끈 경우는 그대로)
  addEventListener("pointerdown", e => { if (e.pointerType === "pen" && !Ink.shield && v !== "0") setShield(true); }, { capture: true, passive: true });
}

export function emptyDoc(ar) { return { v: 1, ar, strokes: [] }; }

// 점 줄이기 (Ramer–Douglas–Peucker). 모양·필압은 그대로, 저장 크기는 1/3~1/5
export function simplify(p, ar, eps = 0.0011){
  if (p.length < 4) return p;
  const X = q => q[0], Y = q => q[1] / ar, P = q => (q[2] ?? 0.5) * 0.012;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const st = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const ax = X(p[a]), ay = Y(p[a]), ap = P(p[a]), dx = X(p[b]) - ax, dy = Y(p[b]) - ay, dp = P(p[b]) - ap, L = dx * dx + dy * dy + dp * dp;
    for (let i = a + 1; i < b; i++) {
      let t = L ? ((X(p[i]) - ax) * dx + (Y(p[i]) - ay) * dy + (P(p[i]) - ap) * dp) / L : 0; t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(X(p[i]) - ax - t * dx, Y(p[i]) - ay - t * dy, P(p[i]) - ap - t * dp);
      if (d > md) { md = d; mi = i; }
    }
    if (md > eps && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

// 점 사이 채우기 (Catmull-Rom 곡선)
// 아이패드 Safari는 펜슬 움직임을 화면 주사율로만 알려줘서, 빨리 쓰면 점이 듬성듬성해 꺾인 선처럼 보여요.
// 점 사이를 부드러운 곡선으로 채워 펜 끝 위치는 그대로 두고 매끄럽게 이어 줘요. 필압은 일정하게 이어 줘요.
function upsample(p, step){
  if (p.length < 3) return p;
  const out = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
    const d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), m = Math.min(12, Math.floor(d / step));
    for (let k = 1; k <= m; k++) {
      const t = k / (m + 1), t2 = t * t, t3 = t2 * t;
      const cr = j => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t3);
      out.push([cr(0), cr(1), p1[2] + (p2[2] - p1[2]) * t]);
    }
    out.push(p2);
  }
  return out;
}

// 획 하나 → SVG path
function pathOf(s, ar) {
  const H = R / ar;
  const hl = s.t === "hl", sm = SMOOTH[s.sm ?? 2] || SMOOTH[2];   // sm 없는 예전 획은 예전 모양 그대로
  const B = !hl && BRUSHES[s.b], size = (s.w || PENS[s.t || "pen"].w) * R * (B ? B.k : 1);
  const raw = s.p.map(q => [q[0] * R, q[1] * H, q[2] ?? 0.5]);
  const pts = s.sm == null ? raw : upsample(raw, Math.max(1.2, size * 0.3));
  const outline = getStroke(pts, {
    size,
    thinning: hl ? 0 : B ? B.thin : sm.thinning, smoothing: hl ? 0.5 : sm.smoothing, streamline: hl ? 0.6 : sm.streamline,
    easing: B && B.ease, simulatePressure: !s.pr, last: true,
    start: { cap: true, taper: B ? B.ts * size : 0 }, end: { cap: true, taper: B ? B.te * size : 0 },
  });
  if (!outline.length) return "";
  const d = outline.reduce((acc, [x0, y0], i, a) => { const [x1, y1] = a[(i + 1) % a.length]; acc.push(x0.toFixed(1), y0.toFixed(1), ((x0 + x1) / 2).toFixed(1), ((y0 + y1) / 2).toFixed(1)); return acc; }, ["M", ...outline[0].map(n => n.toFixed(1)), "Q"]);
  return d.join(" ") + " Z";
}

// ---------- 올가미 선택: 떠 있는 도구 막대 (한 화면에 하나) ----------
// 선택이 있는 필기면은 Ink.selApi 하나뿐이에요. 다른 곳을 쓰거나 도구를 바꾸면 풀려요.
let selBar = null;
function selBarEl(){
  if (selBar) return selBar;
  selBar = document.createElement("div");
  selBar.id = "ink-selbar";
  selBar.innerHTML = `<button data-sa="color" title="지금 펜 색으로 바꾸기"><i></i>색 바꾸기</button><button data-sa="dup">복사</button><button data-sa="del" class="danger">삭제</button><button data-sa="done" title="선택 풀기">✓</button>`;
  selBar.addEventListener("pointerdown", e => e.stopPropagation());
  selBar.addEventListener("click", e => { const b = e.target.closest("[data-sa]"); if (b && Ink.selApi) Ink.selApi.selAction(b.dataset.sa); });
  document.body.appendChild(selBar);
  const re = () => Ink.selApi && Ink.selApi.placeBar();
  addEventListener("scroll", re, { passive: true, capture: true }); addEventListener("resize", re);
  return selBar;
}
Ink.pageCount = new Map();   // 필기면 key → 사용자가 늘린 페이지 수 (빈 페이지는 이 기기에만)
const baseSetTool = Ink.setTool.bind(Ink);
Ink.setTool = t => { if (t.kind !== "lasso" && Ink.selApi) Ink.selApi.clearSel(); baseSetTool(t); };

// 점이 다각형 안에 있나 (가로·세로 같은 비율 좌표)
function inPoly(x, y, poly){
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// 필기면 붙이기. el: position:relative 인 요소(가로:세로 = ar 로 고정)
// multi: true 면 페이지를 아래로 늘릴 수 있어요. y 좌표는 0~페이지 수 (한 페이지 = 1) → 예전 필기와 그대로 호환
export function attach(el, { key, doc, ar, onChange, multi, onPages }) {
  ar = (doc && doc.ar) || ar;
  let D = doc && Array.isArray(doc.strokes) ? { v: 1, ar, strokes: doc.strokes.slice() } : emptyDoc(ar);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "ink-layer");
  svg.setAttribute("preserveAspectRatio", "none");
  el.classList.add("ink-surface");
  el.appendChild(svg);
  const box = document.createElement("div");
  box.className = "ink-sel"; box.innerHTML = `<span class="ink-sel-h" title="끌어서 크기 바꾸기"></span>`;
  el.appendChild(box);
  if (!Ink.hist.has(key)) Ink.hist.set(key, { undo: [], redo: [] });
  const H = () => Ink.hist.get(key);
  const PH = R / ar;   // 한 페이지 높이 (viewBox 단위)

  // ----- 페이지 -----
  let np = 1;
  const contentPages = () => { let m = 0; for (const s of D.strokes) for (const q of s.p) if (q[1] > m) m = q[1]; return Math.max(1, Math.ceil(m - 1e-4)); };
  const layoutPages = () => {
    const n = multi ? Math.max(contentPages(), Ink.pageCount.get(key) || 1) : 1;
    const changed = n !== np; np = n;
    svg.setAttribute("viewBox", `0 0 ${R} ${(PH * np).toFixed(2)}`);
    if (multi) { el.style.setProperty("--ar", String(ar / np)); el.dataset.pages = np; }
    if (multi && onPages) onPages({ pages: np, removable: np > contentPages() });
    return changed;
  };

  // ----- 선택 -----
  let sel = null;   // 선택한 획 id Set
  const selected = () => sel ? D.strokes.filter(s => sel.has(s.id)) : [];
  const bbox = list => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, w = 0;
    for (const s of list) { w = Math.max(w, (s.w || 0.004) * (BRUSHES[s.b] ? BRUSHES[s.b].k : 1)); for (const q of s.p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; } }
    const px = w / 2 + 0.008, py = px * ar;   // 획 굵기 + 여유 (가로·세로 같은 픽셀)
    return { x0: x0 - px, y0: y0 - py, x1: x1 + px, y1: y1 + py };
  };
  const placeBox = () => {
    const list = selected();
    if (!list.length) { box.classList.remove("on"); if (!Ink.selApi || Ink.selApi === api) selBarEl().classList.remove("on"); return; }
    const b = bbox(list);
    Object.assign(box.style, { left: b.x0 * 100 + "%", top: b.y0 / np * 100 + "%", width: (b.x1 - b.x0) * 100 + "%", height: (b.y1 - b.y0) / np * 100 + "%" });
    box.classList.add("on"); api.placeBar();
  };
  const draw = () => {
    layoutPages();
    el.classList.toggle("has-ink", D.strokes.length > 0);
    let seps = "";
    for (let i = 1; i < np; i++) seps += `<line class="page-sep" x1="0" x2="${R}" y1="${(PH * i).toFixed(1)}" y2="${(PH * i).toFixed(1)}"/><text class="page-no" x="${R - 14}" y="${(PH * i + 26).toFixed(1)}">${i + 1}</text>`;
    svg.innerHTML = seps + D.strokes.map(s => sel && sel.has(s.id) ? strokeSvg(s, ar).replace('class="', 'class="sel ') : strokeSvg(s, ar)).join("");
    placeBox();
  };
  const clearSel = () => { if (!sel) return; sel = null; if (Ink.selApi === api) Ink.selApi = null; draw(); };
  const setSel = ids => { if (Ink.selApi && Ink.selApi !== api) Ink.selApi.clearSel(); sel = ids && ids.size ? ids : null; Ink.selApi = sel ? api : (Ink.selApi === api ? null : Ink.selApi); draw(); };
  draw();

  const changed = () => { onChange && onChange(api.doc()); Ink.emit(); };
  const commit = op => { H().undo.push(op); if (H().undo.length > 200) H().undo.shift(); H().redo.length = 0; Ink.last = api; changed(); };
  // 바꾼 획은 새 id로 바꿔 넣어요 → 다른 기기와는 "지우기 + 추가"로 맞춰져요
  const replace = (olds, news) => {
    const at = new Map(olds.map((s, i) => [s.id, news[i]]));
    D.strokes = D.strokes.map(s => at.get(s.id) || s);
    commit({ type: "mod", del: olds, add: news });
  };

  let cur = null, curPath = null, pid = null, erasing = null, lasso = null, lassoPath = null, drag = null;
  const pos = e => { const r = el.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(np, Math.max(0, (e.clientY - r.top) / r.height * np))]; };
  const onSel = e => sel && box.classList.contains("on") && (e.target === box || box.contains(e.target));
  const accepts = e => {
    if (Ink.hidden) return false;
    if (onSel(e)) return e.pointerType !== "mouse" || e.button === 0;   // 선택 상자는 손가락으로도 옮겨요
    if (e.pointerType === "pen") return true;
    if (e.pointerType === "touch") return Ink.mode && Date.now() - Ink.penAt > 800;   // 펜 쓰는 중 손바닥 무시
    return Ink.mode && e.button === 0;
  };

  const eraseAt = (x, y) => {
    const rad = 0.018, W = 1, Hh = 1 / ar;
    const hit = D.strokes.filter(s => s.p.some(q => Math.hypot((q[0] - x) * W, (q[1] - y) * Hh) < rad));
    if (!hit.length) return;
    const ids = new Set(hit.map(s => s.id));
    D.strokes = D.strokes.filter(s => !ids.has(s.id));
    erasing.push(...hit); draw();
  };

  const down = e => {
    if (!accepts(e)) return;
    if (e.pointerType === "pen") Ink.penAt = Date.now();
    if (pid != null) return;
    e.preventDefault(); e.stopPropagation();
    if (document.activeElement && el.contains(document.activeElement)) document.activeElement.blur();
    pid = e.pointerId;
    try { el.setPointerCapture(pid); } catch (_) {}
    const [x, y] = pos(e);
    if (onSel(e)) {   // 선택 상자: 옮기기 / 오른쪽 아래 손잡이: 크기
      const list = selected(), b = bbox(list);
      drag = { mode: e.target.classList.contains("ink-sel-h") ? "scale" : "move", sx: x, sy: y, b, list, dx: 0, dy: 0, k: 1 };
      selBarEl().classList.remove("on");
      return;
    }
    if (Ink.selApi && Ink.selApi !== api) Ink.selApi.clearSel();
    if (Ink.tool.kind === "lasso") {
      clearSel();
      lasso = [[x, y]];
      lassoPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      lassoPath.setAttribute("class", "lasso"); svg.appendChild(lassoPath);
      return;
    }
    clearSel();
    if (Ink.tool.kind === "eraser") { erasing = []; eraseAt(x, y); return; }
    const t = Ink.tool.kind === "hl" ? "hl" : "pen";
    const pr = e.pointerType === "pen" && e.pressure > 0;
    const P = Ink.pens[t];
    cur = { id: rid(), t, c: P.c, w: Math.round(PENS[t].w * (P.z || 1) * 1e5) / 1e5, pr: pr ? 1 : 0, sm: Ink.smooth, p: [[r4(x), r4(y), r4(pr ? e.pressure : 0.5)]] };
    if (t === "pen") cur.b = P.b;
    curPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    curPath.setAttribute("class", clsOf(cur)); const f = fillOf(cur.c); if (f) curPath.style.fill = f;
    svg.appendChild(curPath);
  };
  const dragTransform = () => {
    const { b, dx, dy, k } = drag;
    // 옮기기·크기는 그리는 동안 SVG transform으로만 보여 주고, 손을 떼면 좌표에 반영해요
    const tx = b.x0 * R, ty = b.y0 * PH;
    const tf = `translate(${(dx * R + tx).toFixed(2)} ${(dy * PH + ty).toFixed(2)}) scale(${k.toFixed(4)}) translate(${(-tx).toFixed(2)} ${(-ty).toFixed(2)})`;
    $$p(svg, "path.sel").forEach(p => p.setAttribute("transform", tf));
    Object.assign(box.style, { left: (b.x0 + dx) * 100 + "%", top: (b.y0 + dy) / np * 100 + "%", width: (b.x1 - b.x0) * k * 100 + "%", height: (b.y1 - b.y0) * k / np * 100 + "%" });
  };
  const move = e => {
    if (e.pointerId !== pid) return;
    e.preventDefault();
    if (e.pointerType === "pen") Ink.penAt = Date.now();
    if (drag) {
      const [x, y] = pos(e), { b } = drag;
      if (drag.mode === "move") {   // 필기면 밖으로는 못 나가요
        drag.dx = Math.max(-b.x0, Math.min(1 - b.x1, x - drag.sx));
        drag.dy = Math.max(-b.y0, Math.min(np - b.y1, y - drag.sy));
      } else {
        const w0 = b.x1 - b.x0, h0 = (b.y1 - b.y0) / ar;
        const k = Math.max((x - b.x0) / w0, (y - b.y0) / ar / h0);
        drag.k = Math.max(0.2, Math.min(k, (1 - b.x0) / w0, (np - b.y0) / (b.y1 - b.y0), 6));
      }
      dragTransform(); return;
    }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      const [x, y] = pos(ev);
      if (lasso) { lasso.push([x, y]); continue; }
      if (erasing) { eraseAt(x, y); continue; }
      if (!cur) continue;
      const l = cur.p[cur.p.length - 1];
      if (Math.abs(l[0] - x) < 0.0002 && Math.abs(l[1] - y) < 0.0002) continue;
      // 펜슬 필압이 순간적으로 튀면 굵기가 뚝뚝 바뀌어 보여요 → 살짝 평균 내요
      const pz = cur.pr ? l[2] * 0.55 + (ev.pressure || l[2]) * 0.45 : 0.5;
      cur.p.push([r4(x), r4(y), r4(pz)]);
    }
    if (lasso) lassoPath.setAttribute("d", "M" + lasso.map(q => `${(q[0] * R).toFixed(1)} ${(q[1] * PH).toFixed(1)}`).join(" L") + " Z");
    if (cur) curPath.setAttribute("d", pathOf(cur, ar));
  };
  const up = e => {
    if (e.pointerId !== pid) return;
    pid = null;
    try { el.releasePointerCapture(e.pointerId); } catch (_) {}
    if (drag) {
      const { list, b, dx, dy, k } = drag; drag = null;
      if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4 && Math.abs(k - 1) < 1e-3) { draw(); return; }
      const news = list.map(s => ({ ...s, id: rid(), w: Math.round(s.w * k * 1e5) / 1e5,
        p: s.p.map(q => [r4(b.x0 + (q[0] - b.x0) * k + dx), r4(b.y0 + (q[1] - b.y0) * k + dy), q[2]]) }));
      replace(list, news); setSel(new Set(news.map(s => s.id)));
      return;
    }
    if (lasso) {
      const poly = lasso.map(q => [q[0], q[1] / ar]); lasso = null; lassoPath.remove(); lassoPath = null;
      if (poly.length < 4) { clearSel(); return; }
      const ids = new Set(D.strokes.filter(s => { const n = s.p.filter(q => inPoly(q[0], q[1] / ar, poly)).length; return n && n >= s.p.length * 0.5; }).map(s => s.id));
      setSel(ids); return;
    }
    if (erasing) { const gone = erasing; erasing = null; if (gone.length) commit({ type: "del", strokes: gone }); return; }
    if (!cur) return;
    const s = cur; cur = null; curPath = null;
    if (s.p.length === 1) s.p.push([r4(s.p[0][0] + 0.001), s.p[0][1], s.p[0][2]]);   // 점 찍기
    else if (SMOOTH[s.sm].eps) s.p = simplify(s.p, ar, SMOOTH[s.sm].eps);
    D.strokes.push(s);
    // 마지막 페이지 아래쪽까지 쓰면 다음 페이지를 미리 열어 줘요
    if (multi && Math.max(...s.p.map(q => q[1])) > np - 0.1) Ink.pageCount.set(key, np + 1);
    draw(); commit({ type: "add", strokes: [s] });
  };

  el.addEventListener("pointerdown", down, { capture: true });
  // 보호 중: 손가락·마우스 탭 → 그 자리 입력칸에 포커스 (펜슬 탭·필기 모드는 제외)
  el.addEventListener("click", e => {
    if (!Ink.shield || Ink.mode || Date.now() - Ink.penAt < 700 || onSel(e)) return;
    if (e.target.matches && e.target.matches("input,textarea,button,select,a")) return;
    const f = [...el.querySelectorAll("input,textarea")].find(x => { const r = x.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4; })
      || [...el.querySelectorAll("input,textarea")].map(x => { const r = x.getBoundingClientRect(); return [Math.max(0, r.top - e.clientY, e.clientY - r.bottom), x]; }).sort((p, q) => p[0] - q[0]).map(p => p[1])[0];
    if (!f) return;
    f.focus({ preventScroll: true });
    try { const n = f.value.length; f.setSelectionRange(n, n); } catch (_) {}
  });
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  // iPadOS Safari: 펜슬이 화면을 스크롤하지 않게 (손가락은 그대로 스크롤)
  const stylusGuard = e => { const t = e.touches && e.touches[0]; if ((t && t.touchType === "stylus" && !Ink.hidden) || pid != null) e.preventDefault(); };
  el.addEventListener("touchstart", stylusGuard, { passive: false });
  el.addEventListener("touchmove", stylusGuard, { passive: false });

  const opParts = op => op.type === "add" ? [op.strokes, []] : op.type === "del" ? [[], op.strokes] : [op.add, op.del];
  const applyOp = (add, del) => {
    const gone = new Set(del.map(s => s.id)), byId = new Map(add.map(s => [s.id, s]));
    // 바꾼 획은 원래 자리(겹침 순서)에 그대로 넣어요
    const pairs = new Map(del.map((s, i) => [s.id, add[i]]));
    const out = [];
    for (const s of D.strokes) { if (!gone.has(s.id)) out.push(s); else if (pairs.get(s.id) && add.length === del.length) { out.push(pairs.get(s.id)); byId.delete(pairs.get(s.id).id); } }
    D.strokes = out.concat([...byId.values()]);
  };
  const api = {
    key, el,
    doc: () => ({ v: 1, ar, strokes: D.strokes }),
    // 다른 기기에서 바뀐 내용 반영 (쓰는 중이면 건너뜀)
    setDoc(doc) { if (pid != null) return false; D = { v: 1, ar, strokes: (doc && doc.strokes) ? doc.strokes.slice() : [] }; if (sel) { const have = new Set(D.strokes.map(s => s.id)); sel = new Set([...sel].filter(id => have.has(id))); if (!sel.size) clearSel(); } draw(); return true; },
    undo() {
      const op = H().undo.pop(); if (!op) return;
      const [add, del] = opParts(op); sel = null; if (Ink.selApi === api) Ink.selApi = null;
      applyOp(del, add);
      H().redo.push(op); draw(); changed();
    },
    redo() {
      const op = H().redo.pop(); if (!op) return;
      const [add, del] = opParts(op); sel = null; if (Ink.selApi === api) Ink.selApi = null;
      applyOp(add, del);
      H().undo.push(op); draw(); changed();
    },
    clear() { if (!D.strokes.length) return; clearSel(); const all = D.strokes; D.strokes = []; draw(); commit({ type: "del", strokes: all }); },
    busy: () => pid != null || !!sel,   // 쓰는 중이거나 선택 중이면 다시 그리지 않아요
    clearSel,
    placeBar() {
      const bar = selBarEl();
      if (Ink.selApi !== api || !box.classList.contains("on") || drag) { if (Ink.selApi === api) bar.classList.remove("on"); return; }
      const r = box.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) { bar.classList.remove("on"); return; }
      const P = Ink.pens.pen; bar.querySelector("i").style.background = colorCss(P.c);
      bar.classList.add("on");
      const bw = bar.offsetWidth || 260, bh = bar.offsetHeight || 40;
      bar.style.left = Math.max(8, Math.min(innerWidth - bw - 8, r.left + r.width / 2 - bw / 2)) + "px";
      bar.style.top = (r.top - bh - 10 > 8 ? r.top - bh - 10 : Math.min(innerHeight - bh - 8, r.bottom + 10)) + "px";
    },
    selAction(a) {
      const list = selected(); if (!list.length) return;
      if (a === "done") { clearSel(); return; }
      if (a === "del") { const ids = new Set(list.map(s => s.id)); D.strokes = D.strokes.filter(s => !ids.has(s.id)); sel = null; Ink.selApi = null; draw(); commit({ type: "del", strokes: list }); return; }
      if (a === "dup") {
        const b = bbox(list), off = Math.min(0.03, 1 - b.x1), offY = Math.min(0.03 * ar, np - b.y1);
        const news = list.map(s => ({ ...s, id: rid(), p: s.p.map(q => [r4(q[0] + Math.max(0, off)), r4(q[1] + Math.max(0, offY)), q[2]]) }));
        D.strokes = D.strokes.concat(news); commit({ type: "add", strokes: news }); setSel(new Set(news.map(s => s.id))); return;
      }
      if (a === "color") {
        const news = list.map(s => ({ ...s, id: rid(), c: Ink.pens[s.t === "hl" ? "hl" : "pen"].c }));
        replace(list, news); setSel(new Set(news.map(s => s.id)));
      }
    },
    pages: () => np,
    addPage() { Ink.pageCount.set(key, np + 1); draw(); },
    removePage() { const c = contentPages(); if (np > c) { Ink.pageCount.set(key, np - 1); draw(); } },
  };
  el._ink = api;
  return api;
}
const $$p = (root, q) => [...root.querySelectorAll(q)];

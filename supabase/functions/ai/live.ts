// 에코 실시간 정보: 뉴스·검색·경기 결과·환율·주가
// 뉴스/검색: 네이버 검색 API(비밀값 NAVER_CLIENT_ID / NAVER_CLIENT_SECRET) → 없으면 Google 뉴스 RSS(무료, 키 없음)
// 환율: open.er-api.com (무료, 키 없음) · 주가: Yahoo Finance 시세(무료, 비공식)
export type Item = { title: string; desc: string; date: string; source: string; link: string };
const UA = { "User-Agent": "Mozilla/5.0 (compatible; LifeHubEcho/1.0)" };
const unhtml = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const kdate = (d: string) => { const t = Date.parse(d); if (!t) return ""; const x = new Date(t + 9 * 3600e3); return `${x.getUTCMonth() + 1}/${x.getUTCDate()} ${String(x.getUTCHours()).padStart(2, "0")}:${String(x.getUTCMinutes()).padStart(2, "0")}`; };
async function timed(url: string, init: RequestInit = {}, ms = 7000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); }
}

async function naver(kind: "news" | "webkr" | "blog", query: string, id: string, secret: string): Promise<Item[]> {
  const sort = kind === "news" ? "&sort=date" : "";
  const r = await timed(`https://openapi.naver.com/v1/search/${kind}.json?query=${encodeURIComponent(query)}&display=8${sort}`, { headers: { "X-Naver-Client-Id": id, "X-Naver-Client-Secret": secret } });
  if (!r.ok) throw new Error(`naver ${r.status}`);
  const j = await r.json();
  return (j.items || []).map((x: Record<string, string>) => ({ title: unhtml(x.title || ""), desc: unhtml(x.description || ""), date: kdate(x.pubDate || x.postdate || ""), source: kind === "news" ? (x.originallink ? new URL(x.originallink).hostname.replace(/^www\./, "") : "") : (x.bloggername || ""), link: x.originallink || x.link || "" }));
}
async function googleNews(query: string): Promise<Item[]> {
  const url = query ? `https://news.google.com/rss/search?q=${encodeURIComponent(query + " when:7d")}&hl=ko&gl=KR&ceid=KR:ko` : "https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko";
  const r = await timed(url, { headers: UA });
  if (!r.ok) throw new Error(`gnews ${r.status}`);
  const xml = await r.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map((m) => {
    const g = (tag: string) => unhtml((m[1].match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)) || [])[1] || "");
    const title = g("title"), source = g("source");
    return { title: source && title.endsWith(` - ${source}`) ? title.slice(0, -(source.length + 3)) : title, desc: "", date: kdate(g("pubDate")), source, link: g("link") };
  });
}
// 웹 전체 검색: Tavily (비밀값 TAVILY_API_KEY, 무료 월 1,000회) — 블로그·가게·제품·위키 등 뉴스에 없는 정보
async function tavily(query: string, key: string): Promise<{ items: Item[]; answer: string }> {
  const r = await timed("https://api.tavily.com/search", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, search_depth: "basic", max_results: 6, include_answer: true, topic: "general" }),
  }, 9000);
  if (!r.ok) throw new Error(`tavily ${r.status}`);
  const j = await r.json();
  const items = (j.results || []).map((x: Record<string, string>) => {
    let host = ""; try { host = new URL(x.url).hostname.replace(/^www\./, ""); } catch (_) { /* */ }
    return { title: unhtml(x.title || ""), desc: unhtml(x.content || "").slice(0, 300), date: x.published_date ? kdate(x.published_date) : "", source: host, link: x.url || "" };
  });
  return { items, answer: String(j.answer || "").slice(0, 600) };
}
export async function searchItems(kind: string, query: string): Promise<{ items: Item[]; provider: string; answer?: string }> {
  const tk = Deno.env.get("TAVILY_API_KEY");
  // 일반 검색은 Tavily 우선 (뉴스·경기는 아래 뉴스 소스로 아껴 씀)
  if (tk && kind === "search") { try { const t = await tavily(query, tk); if (t.items.length) return { ...t, provider: "웹 검색" }; } catch (_) { /* 아래로 */ } }
  const id = Deno.env.get("NAVER_CLIENT_ID"), secret = Deno.env.get("NAVER_CLIENT_SECRET");
  if (id && secret) {
    try {
      if (kind === "search") {
        const [w, b] = await Promise.all([naver("webkr", query, id, secret).catch(() => []), naver("blog", query, id, secret).catch(() => [])]);
        const items = [...w.slice(0, 4), ...b.slice(0, 4)];
        if (items.length) return { items, provider: "네이버" };
      } else {
        const items = await naver("news", query || "주요 뉴스", id, secret);
        if (items.length) return { items, provider: "네이버 뉴스" };
      }
    } catch (_) { /* 아래 Google 뉴스로 */ }
  }
  const news = await googleNews(kind === "news" && /^(주요|오늘|최신)?\s*뉴스$/.test(query) ? "" : query).catch(() => [] as Item[]);
  // 뉴스에서 못 찾은 경기·뉴스 질문은 웹 검색으로 한 번 더
  if (!news.length && tk && query) { try { const t = await tavily(query, tk); if (t.items.length) return { ...t, provider: "웹 검색" }; } catch (_) { /* */ } }
  return { items: news, provider: "Google 뉴스" };
}

const CUR: Record<string, string> = { USD: "달러", JPY: "엔", EUR: "유로", CNY: "위안", GBP: "파운드", KRW: "원", VND: "동", THB: "바트", TWD: "대만 달러", HKD: "홍콩 달러", AUD: "호주 달러", CAD: "캐나다 달러", CHF: "스위스 프랑", SGD: "싱가포르 달러", PHP: "페소" };
const josa = (w: string, a: string, b: string) => { const c = w.charCodeAt(w.length - 1); return w + (c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 ? a : b); };
const num = (n: number, d = 0) => n.toLocaleString("ko-KR", { maximumFractionDigits: d, minimumFractionDigits: 0 });
export async function fx(base = "USD", quote = "KRW", amount?: number | null) {
  base = String(base || "USD").toUpperCase().slice(0, 3); quote = String(quote || "KRW").toUpperCase().slice(0, 3);
  const r = await timed(`https://open.er-api.com/v6/latest/${base}`);
  const j = await r.json();
  const rate = j?.rates?.[quote]; if (!rate) throw new Error("환율을 찾지 못했어요");
  const unit = base === "JPY" && quote === "KRW" && !amount ? 100 : 1; // 엔화는 100엔 기준
  const a = Number(amount) || unit, val = a * rate;
  const when = kdate(j.time_last_update_utc);
  return { say: `${josa(num(a) + (CUR[base] || base), "은", "는")} 약 ${num(val, val < 100 ? 2 : 0)}${CUR[quote] || quote}입니다. ${unit === 100 && a === 100 ? "" : `1${CUR[base] || base} 기준 ${num(rate, rate < 100 ? 2 : 1)}${CUR[quote] || quote}, `}${when} 기준 환율입니다.`, sources: [] };
}
export async function stock(symbol: string, name = "") {
  symbol = String(symbol || "").toUpperCase().replace(/[^A-Z0-9.^=-]/g, "").slice(0, 15);
  if (!symbol) throw new Error("종목을 찾지 못했어요");
  const r = await timed(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`, { headers: UA });
  if (!r.ok) throw new Error(`stock ${r.status}`);
  const m = (await r.json())?.chart?.result?.[0]?.meta; if (!m || !m.regularMarketPrice) throw new Error("시세를 찾지 못했어요");
  const p = m.regularMarketPrice, prev = m.chartPreviousClose || m.previousClose, ch = prev ? (p - prev) / prev * 100 : 0;
  const cur = m.currency === "KRW" ? "원" : m.currency === "USD" ? "달러" : ` ${m.currency}`;
  const t = new Date((m.regularMarketTime || 0) * 1000 + 9 * 3600e3), open = Date.now() / 1000 - (m.regularMarketTime || 0) < 20 * 60;
  const label = name || m.longName || m.shortName || symbol;
  return { say: `${label} 주가는 ${open ? "지금" : `${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일 마감 기준`} ${num(p, m.currency === "KRW" ? 0 : 2)}${cur}이고, 전일보다 ${Math.abs(ch).toFixed(2)}퍼센트 ${ch > 0.005 ? "올랐습니다" : ch < -0.005 ? "내렸습니다" : "변동이 거의 없습니다"}.`, sources: [{ title: `${label} 시세 (Yahoo Finance)`, link: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}` }] };
}

// ---- 경기 일정·결과: ESPN 공개 데이터 (무료·키 없음) — 축구 주요 리그·챔스, NBA, MLB, NFL, NHL ----
const SPORT_PATH: Record<string, string> = { nba: "basketball/nba", wnba: "basketball/wnba", mlb: "baseball/mlb", nfl: "football/nfl", nhl: "hockey/nhl" };
const sportPath = (league: string) => SPORT_PATH[league] || `soccer/${league}`;
const DOWK = ["일", "월", "화", "수", "목", "금", "토"];
function kTime(iso: string) {
  const x = new Date(Date.parse(iso) + 9 * 3600e3), h = x.getUTCHours(), m = x.getUTCMinutes();
  const part = h === 0 ? "밤" : h < 6 ? "새벽" : h < 12 ? "오전" : h < 18 ? "오후" : "밤";
  const day = `${x.getUTCMonth() + 1}월 ${x.getUTCDate()}일 ${DOWK[x.getUTCDay()]}요일`;
  return h === 0 ? `${day} 0시${m ? ` ${m}분` : ""}` : `${day} ${part} ${h % 12 || 12}시${m ? ` ${m}분` : ""}`;
}
export async function sportsSchedule(team: string, league: string, want: "next" | "last", label = "") {
  team = String(team || "").trim(); league = String(league || "eng.1").trim().toLowerCase();
  if (!team) throw new Error("팀 이름 없음");
  const base = `https://site.api.espn.com/apis/site/v2/sports/${sportPath(league)}`;
  const H = { headers: { ...UA, Accept: "application/json" } };
  const tj = await (await timed(`${base}/teams`, H)).json();
  const teams = tj?.sports?.[0]?.leagues?.[0]?.teams?.map((t: { team: Record<string, string> }) => t.team) || [];
  const q = team.toLowerCase();
  const t = teams.find((x: Record<string, string>) => [x.displayName, x.shortDisplayName, x.name, x.nickname, x.abbreviation].some((v) => v && v.toLowerCase() === q))
    || teams.find((x: Record<string, string>) => [x.displayName, x.shortDisplayName, x.location].some((v) => v && (v.toLowerCase().includes(q) || q.includes(v.toLowerCase()))));
  if (!t) throw new Error("팀을 찾지 못함");
  const sj = await (await timed(`${base}/teams/${t.id}/schedule${want === "next" && !SPORT_PATH[league] ? "?fixture=true" : ""}`, H)).json();
  // deno-lint-ignore no-explicit-any
  const evs: any[] = (sj.events || []).slice().sort((a: { date: string }, b: { date: string }) => Date.parse(a.date) - Date.parse(b.date));
  const now = Date.now();
  // deno-lint-ignore no-explicit-any
  const opp = (e: any) => { const cs = e.competitions?.[0]?.competitors || []; const me = cs.find((c: any) => c.team?.id === t.id) || {}; const ot = cs.find((c: any) => c.team?.id !== t.id) || {}; return { me, ot, home: me.homeAway === "home" }; };
  // deno-lint-ignore no-explicit-any
  const score = (c: any) => typeof c.score === "object" ? c.score?.displayValue : c.score;
  const name = label || t.displayName;
  const named = new Set<string>(label ? [] : [t.displayName]);
  if (want === "next") {
    const up = evs.filter((e) => Date.parse(e.date) > now - 3 * 3600e3).slice(0, 3);
    up.forEach((e) => { const n = opp(e).ot.team?.displayName; if (n) named.add(n); });
    if (!up.length) return { say: `${name}의 예정된 경기를 찾지 못했습니다.`, sources: [] };
    const parts = up.map((e, i) => { const { ot, home } = opp(e); return `${kTime(e.date)} ${ot.team?.displayName || "상대 미정"} 상대 ${home ? "홈" : "원정"} 경기`; });
    return { say: `${name}의 다음 경기는 ${parts[0]}입니다.${parts.length > 1 ? ` 이어서 ${parts.slice(1).join(", ")}가 있습니다.` : ""} 시간은 한국 시간 기준입니다.`, teams: [...named], sources: [{ title: `${name} 일정 (ESPN)`, link: `https://www.espn.com/${SPORT_PATH[league] ? league : "soccer"}/team/fixtures/_/id/${t.id}` }] };
  }
  const done = evs.filter((e) => Date.parse(e.date) < now && e.competitions?.[0]?.status?.type?.completed !== false).slice(-3).reverse();
  done.forEach((e) => { const n = opp(e).ot.team?.displayName; if (n) named.add(n); });
  if (!done.length) return { say: `${name}의 최근 경기 결과를 찾지 못했습니다.`, sources: [] };
  const parts = done.map((e, i) => { const { me, ot, home } = opp(e); const a = Number(score(me)), b = Number(score(ot)); const res = isNaN(a) || isNaN(b) ? "" : a > b ? "승리" : a < b ? "패배" : "무승부";
    return `${kTime(e.date).replace(/ (새벽|오전|오후|밤) .*/, "")} ${ot.team?.displayName || ""} 상대 ${home ? "홈" : "원정"} 경기 ${isNaN(a) ? "" : `${a}대 ${b} `}${res}`.trim(); });
  return { say: `${name}의 최근 경기는 ${parts[0]}입니다.${parts.length > 1 ? ` 그 전에는 ${parts.slice(1).join(", ")}였습니다.` : ""}`, teams: [...named], sources: [{ title: `${name} 결과 (ESPN)`, link: `https://www.espn.com/${SPORT_PATH[league] ? league : "soccer"}/team/results/_/id/${t.id}` }] };
}

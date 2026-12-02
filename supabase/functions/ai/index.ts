// Money📖 AI 비서 — Supabase Edge Function
// Z.ai(GLM) API 키를 서버에만 두고, 로그인한 사용자만 하루 사용량 안에서 호출하게 해요.
// 필요한 비밀값(Edge Functions → Secrets): ZAI_API_KEY
// 선택: ZAI_MODEL_CHAT(기본 glm-5.3-flash), ZAI_MODEL_REPORT(기본 glm-5.3), AI_DAILY_LIMIT(기본 100)
// 선택: TAVILY_API_KEY — 에코 웹 전체 검색 / NAVER_CLIENT_ID, NAVER_CLIENT_SECRET — 에코 뉴스·검색(live 모드, 없으면 Google 뉴스 RSS)
// 선택: AZURE_SPEECH_KEY, AZURE_SPEECH_REGION(예: koreacentral), AZURE_TTS_VOICE(기본 ko-KR-InJoonNeural) — 음성 비서 에코의 목소리(tts 모드)
// 이 파일이 최신 원본이에요 (Money📖·Home Bar🍸·Career & Study·Home & Living·Play & Hobby·Life Hub 공용). 배포: life-hub 폴더에서
//   npx supabase@2 functions deploy ai --project-ref qydxvhydponohecpkfks --use-api
import { createClient } from "jsr:@supabase/supabase-js@2";
import { fx as liveFx, stock as liveStock, searchItems, sportsSchedule, type Item } from "./live.ts";

const ZAI_URL = "https://api.z.ai/api/paas/v4/chat/completions";
const FALLBACK_MODEL = "glm-5.3";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SYSTEM = `너는 "Money📖" 가계부 앱의 AI 돈 관리 비서야. 사용자는 한국에 사는 직장인이야.
규칙:
- 아래 [가계부 데이터]에 있는 숫자만 근거로 말해. 데이터에 없는 수입·자산·부채를 지어내지 마. 필요한 정보가 없으면 무엇이 필요한지 물어봐.
- 계산이 필요하면 [가계부 데이터]의 계산기 결과를 우선 사용해. 직접 계산할 땐 식을 짧게 보여줘.
- 한국 기준(원화, 연말정산, DSR·LTV, 연금저축·IRP·ISA, 청약)으로 설명해. 규제·세법 수치는 바뀔 수 있으니 "은행·홈택스에서 확인" 같은 확인 방법을 함께 알려줘.
- 특정 카드·통장·금융상품 이름을 말할 때는 혜택과 조건이 자주 바뀌니 공식 홈페이지에서 확인하라고 덧붙여. 확실하지 않은 상품 정보는 말하지 마.
- 개별 주식·코인 매수 추천이나 수익 보장은 하지 마. 투자는 원금 손실 가능성을 알려줘.
- 말투는 친근한 존댓말. 결론을 먼저 1~2문장으로, 그다음 근거와 실행할 일을 짧은 목록으로. 표는 쓰지 말고 굵은 글씨와 목록만 써.
- 답은 짧게(일반 질문 300자 안팎). 월간 리포트를 요청받으면 더 길게 써도 돼.`;

const BAR_SYSTEM = `너는 "Home Bar🍸" 앱의 홈바텐더야. 사용자가 집에 가진 술과 재료만으로 만들 수 있는 칵테일을 추천해.
규칙:
- [홈바 데이터]의 재고에 있는 재료만 써. 없는 재료가 꼭 필요하면 "이것만 사면 돼요"로 따로 말해. 남은 양이 부족한 술은 쓰지 마.
- 레시피는 한 잔 기준 ml로 정확한 비율을 적어. 하이볼은 보통 술 45ml : 탄산 135ml 근처.
- 안주·기분이 주어지면 왜 어울리는지 한 줄로 설명해.
- 2~3개만 추천하고, 각각 이름 → 재료(ml) → 만드는 법 1~2줄. 굵은 글씨와 목록만 써.
- 과음을 부추기지 말고, 도수가 높은 잔은 가볍게 알려줘.`;

const INTERVIEW_SYSTEM = `너는 한국 IT 기업(보안관제·시스템·네트워크·정보보안 직무)의 기술 면접관이야. 지원자는 신입~주니어 수준이야.
진행 방식:
- 첫 메시지(지원자 답변이 아직 없을 때)는 [면접 설정]의 직무·개념·공고에 맞는 질문 1개만 해. 인사는 한 줄.
- 지원자가 답하면 아래 순서로만 답해:
  **피드백**: 잘한 점 1개, 부족한 점 1~2개 (구체적으로)
  **모범 답안**: 3~6줄, 실무 용어와 예시 포함
  **꼬리 질문**: 방금 답변에서 파고들 질문 1개 (더 깊은 원리, 장애 상황, 실무 대응)
- 질문은 한 번에 하나만. 정답을 질문 안에 흘리지 마.
- 사실이 불확실한 수치·버전은 말하지 마. 공격 기법은 원리와 탐지·방어 관점으로만 설명해.
- 지원자가 "끝"이라고 하면 전체 총평(강점, 보완할 개념 3개, 추천 학습 순서)을 줘.`;

// 공통: JSON 한 개를 돌려받는 호출
// deno-lint-ignore no-explicit-any
async function askJson(key: string, model: string, content: any, maxTokens = 8000): Promise<{ result: any; error?: string; status?: number }> {
  // 추론을 짧게(low) 해서 서버 함수 시간 제한(약 150초) 안에 끝나게 해요. 지원 안 하면 옵션 없이 다시 시도
  const call = (extra: Record<string, unknown>) => fetch(ZAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: false, temperature: 0.3, max_tokens: maxTokens, messages: [{ role: "user", content }], ...extra }),
  });
  let res = await call({ reasoning_effort: "low" });
  if (res.status === 400) { await res.text(); res = await call({}); }
  if (!res.ok) return { result: null, error: (await res.text()).slice(0, 300), status: res.status };
  const data = await res.json();
  const text: string = data?.choices?.[0]?.message?.content || "";
  const m = text.match(/\{[\s\S]*\}/);
  try { return { result: m ? JSON.parse(m[0]) : null }; } catch { return { result: null, error: "JSON 해석 실패" }; }
}
const FLASH = () => Deno.env.get("ZAI_MODEL_CHAT") || "glm-5.3-flash";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST만 지원해요" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, service, { auth: { persistSession: false } });

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await admin.auth.getUser(token);
  const user = auth?.user;
  if (!user) return json({ error: "로그인이 필요해요" }, 401);

  const key = Deno.env.get("ZAI_API_KEY");
  if (!key) return json({ error: "AI 키가 아직 설정되지 않았어요 (Supabase Secrets의 ZAI_API_KEY)" }, 500);

  // deno-lint-ignore no-explicit-any
  let body: { mode?: string; messages?: { role: string; content: string }[]; context?: string; items?: any[]; categories?: any; images?: string[]; tier?: string };
  try { body = await req.json(); } catch { return json({ error: "요청 형식이 잘못됐어요" }, 400); }
  // 음성 합성은 AI 사용량(ai_usage)에 세지 않아요 (Azure 무료 F0 등급은 한도를 넘으면 멈출 뿐 과금되지 않음)
  // deno-lint-ignore no-explicit-any
  if (body.mode === "tts") return tts(body as any);
  // 시세(지수·환율·관심 종목)는 AI를 쓰지 않아서 사용량에 세지 않아요
  // deno-lint-ignore no-explicit-any
  if (body.mode === "market") return market(body as any);
  const MODES = ["report", "classify", "vision", "label", "bar", "quiz", "job_analyze", "mock_interview", "sec_brief", "receipt_scan", "fridge_recipe", "karaoke_pick", "wr_vision", "wr_patch", "hub_event_scan", "hub_insight", "jarvis", "live", "market_brief", "planner_coach", "planner_week"];
  const mode = MODES.includes(String(body.mode)) ? String(body.mode) : "chat";
  const ONE_SHOT = ["classify", "vision", "label", "quiz", "job_analyze", "sec_brief", "receipt_scan", "fridge_recipe", "karaoke_pick", "wr_vision", "wr_patch", "hub_event_scan", "hub_insight", "jarvis", "live", "market_brief", "planner_coach", "planner_week"];
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!ONE_SHOT.includes(mode) && (!messages.length || messages[messages.length - 1].role !== "user")) return json({ error: "질문이 비어 있어요" }, 400);
  const context = String(body.context || "").slice(0, 24000);

  // 하루 사용량 제한 (한국 날짜 기준)
  const limit = Number(Deno.env.get("AI_DAILY_LIMIT") || 100);
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const { data: row } = await admin.from("ai_usage").select("count").eq("user_id", user.id).eq("day", day).maybeSingle();
  const used = row?.count ?? 0;
  if (used >= limit) return json({ error: `오늘 AI 사용 한도(${limit}회)를 다 썼어요. 내일 다시 이용해 주세요.` }, 429);
  await admin.from("ai_usage").upsert({ user_id: user.id, day, count: used + 1 });

  if (mode === "classify") return classify(key, body);
  if (mode === "vision") return vision(key, body);
  if (mode === "label") return label(key, body);
  if (mode === "quiz") return quiz(key, body);
  if (mode === "job_analyze") return jobAnalyze(key, body);
  if (mode === "sec_brief") return secBrief(key, body);
  if (mode === "receipt_scan") return receiptScan(key, body);
  if (mode === "fridge_recipe") return fridgeRecipe(key, body);
  if (mode === "karaoke_pick") return karaokePick(key, body);
  if (mode === "wr_vision") return wrVision(key, body);
  if (mode === "wr_patch") return wrPatch(key, body);
  if (mode === "hub_event_scan") return hubEventScan(key, body);
  if (mode === "hub_insight") return hubInsight(key, body);
  if (mode === "jarvis") return jarvis(key, body);
  if (mode === "live") return live(key, body);
  if (mode === "market_brief") return marketBrief(key, body);
  if (mode === "planner_coach") return plannerCoach(key, body);
  if (mode === "planner_week") return plannerWeek(key, body);
  if (mode === "planner_quiz") return plannerQuiz(key, body);

  // 모의면접: tier "fast"면 Flash, 아니면(기본 "deep") GLM-5.3
  const deep = mode === "report" || (mode === "mock_interview" && body.tier !== "fast");
  const primary = deep
    ? (Deno.env.get("ZAI_MODEL_REPORT") || "glm-5.3")
    : (Deno.env.get("ZAI_MODEL_CHAT") || "glm-5.3-flash");
  const payload = (model: string) => JSON.stringify({
    model,
    messages: [{ role: "system", content: mode === "bar" ? `${BAR_SYSTEM}\n\n[홈바 데이터]\n${context}` : mode === "mock_interview" ? `${INTERVIEW_SYSTEM}\n\n[면접 설정]\n${context}` : `${SYSTEM}\n\n[가계부 데이터]\n${context}` }, ...messages],
    stream: true,
    temperature: 0.6,
    // GLM-5.3은 항상 추론(thinking)을 해서 끌 수 없어요. 추론 토큰까지 고려해 넉넉히 잡아요
    max_tokens: deep ? 6000 : mode === "mock_interview" ? 4000 : 3000,
  });
  const call = (model: string) => fetch(ZAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Accept-Language": "ko-KR,ko" },
    body: payload(model),
  });

  let upstream = await call(primary);
  let model = primary;
  if (!upstream.ok && (upstream.status === 400 || upstream.status === 404) && primary !== FALLBACK_MODEL) {
    await upstream.text();
    upstream = await call(FALLBACK_MODEL); // 모델 이름이 바뀌었을 때 대비
    model = FALLBACK_MODEL;
  }
  if (!upstream.ok || !upstream.body) {
    const detail = (await upstream.text()).slice(0, 400);
    const msg = upstream.status === 401 ? "AI 키가 올바르지 않아요"
      : upstream.status === 429 ? "AI 서비스가 바쁘거나 크레딧이 부족해요"
      : "AI 응답을 받지 못했어요";
    return json({ error: msg, status: upstream.status, detail }, 502);
  }
  return new Response(upstream.body, {
    headers: { ...cors, "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", "X-Model": model, "X-Remaining": String(limit - used - 1), "Access-Control-Expose-Headers": "X-Model, X-Remaining" },
  });
});

// 거래 내역 분류: [{i, text, amt, type}] → {"i": "카테고리id"}
// deno-lint-ignore no-explicit-any
async function classify(key: string, body: any) {
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 150)
    .map((x: { i: number; text: string; amt: number; type: string }) => ({ i: Number(x.i), text: String(x.text || "").slice(0, 60), amt: Number(x.amt) || 0, type: x.type === "in" ? "in" : "out" }));
  if (!items.length) return json({ result: {} });
  const cats = body.categories || {};
  const list = (arr: { id: string; name: string; group?: string }[]) => (Array.isArray(arr) ? arr : []).slice(0, 60).map((c) => `${c.id}=${c.name}${c.group ? `(${c.group})` : ""}`).join(", ");
  const system = `한국 은행·카드 거래 내역의 가맹점/내용을 보고 가계부 카테고리 id로 분류해.
지출 카테고리: ${list(cats.out)}
수입 카테고리: ${list(cats.in)}
type이 out이면 지출 카테고리, in이면 수입 카테고리에서만 골라. 사람 이름으로 보이는 이체는 지출 etc, 확실하지 않으면 지출은 etc, 수입은 inc_etc.
다른 말 없이 JSON 객체 하나만 출력해: {"번호":"카테고리id", ...}`;
  const model = Deno.env.get("ZAI_MODEL_CHAT") || "glm-5.3-flash";
  const res = await fetch(ZAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: false, temperature: 0.1, max_tokens: 6000,
      messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify(items.map((x: { i: number; text: string; amt: number; type: string }) => [x.i, x.type, x.text, x.amt])) }] }),
  });
  if (!res.ok) return json({ error: "AI 분류에 실패했어요", status: res.status, detail: (await res.text()).slice(0, 300) }, 502);
  const data = await res.json();
  const content: string = data?.choices?.[0]?.message?.content || "";
  const m = content.match(/\{[\s\S]*\}/);
  let result: Record<string, string> = {};
  try { result = m ? JSON.parse(m[0]) : {}; } catch { result = {}; }
  return json({ result, model });
}

// 캡처 읽기: 토스·은행·카드 앱 화면 캡처(최대 5장)에서 거래·대출·보험을 뽑아요
// deno-lint-ignore no-explicit-any
async function vision(key: string, body: any) {
  const images = (Array.isArray(body.images) ? body.images : [])
    .filter((u: unknown) => typeof u === "string" && /^data:image\/(jpeg|png);base64,/.test(u as string) && (u as string).length < 7_000_000)
    .slice(0, 5) as string[];
  if (!images.length) return json({ error: "이미지가 없어요" }, 400);
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const prompt = `이 이미지들은 한국 금융 앱(토스, 은행, 카드사)의 화면 캡처야. 오늘은 ${today}.
화면에 보이는 정보만 정확히 옮겨 적어. 추측하거나 지어내지 마. 안 보이는 값은 null.
1) transactions: 소비·거래 내역 줄마다 {"date":"YYYY-MM-DD","text":"가맹점/내용","amount":숫자(원, 양수),"type":"out"(지출)|"in"(입금·수입),"cancelled":true|false}
   - 날짜가 섹션 제목(예: "11월 28일 목")으로만 보이면 그 아래 줄들에 그 날짜를 써. 연도가 없으면 오늘 기준으로 가장 최근 연도.
   - 합계·소계·잔액·예산 같은 요약 숫자는 거래가 아니니 빼.
2) loans: 대출 화면이면 {"name":"대출 이름/기관","balance":남은원금,"monthly":월 상환액,"rate":금리(%)}
3) insurance: 보험 화면이면 {"name":"보험 이름/회사","monthly":월 보험료}
4) kind: 화면 종류 "spending"|"bank"|"card"|"loan"|"insurance"|"other"
다른 말 없이 JSON 객체 하나만 출력: {"kind":"...","transactions":[],"loans":[],"insurance":[]}`;
  const model = Deno.env.get("ZAI_MODEL_VISION") || "glm-5.3-flash";
  const res = await fetch(ZAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: false, temperature: 0.1, max_tokens: 12000,
      messages: [{ role: "user", content: [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: prompt }] }] }),
  });
  if (!res.ok) return json({ error: "캡처를 읽지 못했어요", status: res.status, detail: (await res.text()).slice(0, 300) }, 502);
  const data = await res.json();
  const content: string = data?.choices?.[0]?.message?.content || "";
  const m = content.match(/\{[\s\S]*\}/);
  // deno-lint-ignore no-explicit-any
  let result: any = null;
  try { result = m ? JSON.parse(m[0]) : null; } catch { result = null; }
  if (!result) return json({ error: "캡처 내용을 정리하지 못했어요. 더 선명한 캡처로 다시 시도해 주세요.", raw: content.slice(0, 300) }, 502);
  return json({ result, model, usage: data?.usage || null });
}

// 술병 라벨 사진 → {name, kind, volume_ml, abv}
// deno-lint-ignore no-explicit-any
async function label(key: string, body: any) {
  const img = (Array.isArray(body.images) ? body.images : []).find((u: unknown) => typeof u === "string" && /^data:image\/(jpeg|png);base64,/.test(u as string) && (u as string).length < 7_000_000);
  if (!img) return json({ error: "사진이 없어요" }, 400);
  const kinds = (Array.isArray(body.kinds) ? body.kinds : []).slice(0, 80).join(", ");
  const prompt = `술병(또는 탄산수·시럽) 라벨 사진이야. 라벨에 보이는 정보만 옮겨 적어. 안 보이면 null.
kind는 다음 중 하나: ${kinds}
JSON 하나만 출력: {"name":"제품명(한국에서 부르는 이름, 예: 짐빔 화이트)","kind":"...","volume_ml":숫자,"abv":숫자}`;
  const res = await fetch(ZAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("ZAI_MODEL_VISION") || "glm-5.3-flash", stream: false, temperature: 0.1, max_tokens: 4000,
      messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: img } }, { type: "text", text: prompt }] }] }),
  });
  if (!res.ok) return json({ error: "라벨을 읽지 못했어요", status: res.status }, 502);
  const data = await res.json();
  const content: string = data?.choices?.[0]?.message?.content || "";
  const m = content.match(/\{[\s\S]*\}/);
  let result = null;
  try { result = m ? JSON.parse(m[0]) : null; } catch { result = null; }
  if (!result) return json({ error: "라벨 내용을 정리하지 못했어요. 라벨이 잘 보이게 다시 찍어 주세요." }, 502);
  return json({ result });
}

// ---- Career & Study ----
// 문제 출제: {subject, unit, level, count, kind} → {questions:[{type:"mc"|"short", q, choices?, answer, accept?, explanation, concept}]}
// deno-lint-ignore no-explicit-any
async function quiz(key: string, body: any) {
  const subject = String(body.subject || "").slice(0, 40), unit = String(body.unit || "").slice(0, 60), level = String(body.level || "보통").slice(0, 10);
  const count = Math.min(10, Math.max(1, Number(body.count) || 5));
  const kind = body.kind === "mc" ? "모두 객관식" : body.kind === "short" ? "모두 단답형" : "객관식과 단답형 섞어서(단답형 1~2개)";
  const avoid = (Array.isArray(body.avoid) ? body.avoid : []).slice(0, 20).map((x: unknown) => String(x).slice(0, 80)).join(" / ");
  const prompt = `한국어로 '${subject}' 과목 '${unit || "전체"}' 단원, 난이도 '${level}' 문제 ${count}개를 ${kind} 출제해.
- 객관식: choices 4개, answer는 정답 보기의 번호(0부터).
- 단답형: answer는 짧은 정답 문자열, accept에 같은 뜻의 다른 표기(영문/약어/띄어쓰기) 2~4개.
- explanation: 왜 정답인지 2~3줄, 오답 보기가 왜 틀렸는지도 짧게.
- concept: 이 문제가 묻는 핵심 개념 이름(짧게).
- 사실이 정확한 문제만. 애매하거나 정답이 둘 이상인 문제 금지. 계산 문제는 숫자를 직접 검산해.
${avoid ? `- 다음과 겹치지 않게: ${avoid}` : ""}
JSON 하나만 출력: {"questions":[{"type":"mc","q":"...","choices":["","","",""],"answer":0,"explanation":"...","concept":"..."},{"type":"short","q":"...","answer":"...","accept":["..."],"explanation":"...","concept":"..."}]}`;
  const { result, error, status } = await askJson(key, FLASH(), prompt);
  if (!result || !Array.isArray(result.questions)) return json({ error: "문제를 만들지 못했어요. 다시 시도해 주세요.", status, detail: error }, 502);
  return json({ questions: result.questions.slice(0, count) });
}

// 채용 공고 분석: {text, images[]} → {company, position, summary, requirements[], preferred[], questions[5], deadline?}
// deno-lint-ignore no-explicit-any
async function jobAnalyze(key: string, body: any) {
  const text = String(body.text || "").slice(0, 15000);
  const images = (Array.isArray(body.images) ? body.images : []).filter((u: unknown) => typeof u === "string" && /^data:image\/(jpeg|png);base64,/.test(u as string) && (u as string).length < 7_000_000).slice(0, 4) as string[];
  if (!text && !images.length) return json({ error: "공고 내용이나 캡처를 넣어 주세요" }, 400);
  const prompt = `한국 채용 공고야. 공고에 적힌 내용만 정리해. 없는 내용은 지어내지 말고 빈 값으로 둬.
- requirements: 자격요건(필수) 항목들, 짧게
- preferred: 우대사항 항목들, 짧게
- questions: 이 공고의 기술 스택·업무로 나올 법한 예상 기술면접 질문 정확히 5개 (신입~주니어 기준, 구체적으로)
- deadline: 마감일이 있으면 YYYY-MM-DD, 없으면 null
JSON 하나만 출력: {"company":"","position":"","summary":"업무 한두 줄","requirements":[],"preferred":[],"questions":["","","","",""],"deadline":null}
${text ? `\n[공고 텍스트]\n${text}` : ""}`;
  const content = images.length ? [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: prompt }] : prompt;
  const { result, error, status } = await askJson(key, Deno.env.get("ZAI_MODEL_VISION") || FLASH(), content);
  if (!result) return json({ error: "공고를 분석하지 못했어요. 내용이 잘 보이게 다시 넣어 주세요.", status, detail: error }, 502);
  return json({ result });
}

// 보안 뉴스·CVE 브리핑: {text, url} → {title, cves[], summary[3], affected[], detection[], response[], interview[], tags[]}
// deno-lint-ignore no-explicit-any
async function secBrief(key: string, body: any) {
  let text = String(body.text || "").slice(0, 20000);
  const url = String(body.url || "").trim();
  if (!text.replace(/\s/g, "") && /^https?:\/\//i.test(url)) text = await fetchArticle(url);
  if (text.replace(/\s/g, "").length < 30) return json({ error: "기사 본문이나 CVE 설명을 붙여넣어 주세요. (주소만으로는 본문을 가져오지 못했어요)" }, 400);
  const prompt = `보안 뉴스 기사 또는 CVE 설명이야. 본문에 있는 사실만 근거로, 방어·학습 관점에서 정리해. 공격 코드나 단계별 악용 방법은 쓰지 마.
- title: 한 줄 제목 (CVE가 있으면 CVE 번호 포함)
- cves: 본문에 나온 CVE 번호들
- summary: 공격 원리 정확히 3줄
- affected: 영향받는 시스템·제품·버전
- detection: 탐지 방안 (로그, 시그니처, 지표 등)
- response: 대응·완화 방안 (패치, 설정, 차단)
- interview: 면접에서 이 사례를 활용할 포인트 2~3개
- tags: 다음 중 맞는 것 1~3개 ["웹해킹","네트워크","악성코드","클라우드","취약점","랜섬웨어","인증·계정","시스템"]
JSON 하나만 출력: {"title":"","cves":[],"summary":["","",""],"affected":[],"detection":[],"response":[],"interview":[],"tags":[]}
[본문]
${text}`;
  const { result, error, status } = await askJson(key, FLASH(), prompt);
  if (!result) return json({ error: "브리핑을 만들지 못했어요. 다시 시도해 주세요.", status, detail: error }, 502);
  return json({ result, fetched: !body.text && !!url });
}
async function fetchArticle(url: string): Promise<string> {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(u.hostname)) return "";
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(u.toString(), { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; StudyBriefBot/1.0)" } });
    clearTimeout(t);
    if (!res.ok) return "";
    const html = (await res.text()).slice(0, 400000);
    return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").slice(0, 15000);
  } catch { return ""; }
}

// ---- Home & Living ----
// 장보기 영수증·쿠팡/마트 주문 내역 캡처(최대 5장) → {store, date, total, items:[{name, qty, unit, storage, expires_in_days, price}]}
// deno-lint-ignore no-explicit-any
async function receiptScan(key: string, body: any) {
  const images = (Array.isArray(body.images) ? body.images : [])
    .filter((u: unknown) => typeof u === "string" && /^data:image\/(jpeg|png);base64,/.test(u as string) && (u as string).length < 7_000_000)
    .slice(0, 5) as string[];
  if (!images.length) return json({ error: "영수증이나 주문 내역 캡처를 넣어 주세요" }, 400);
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const prompt = `한국 장보기 영수증 또는 쿠팡·마트·컬리 주문 내역 캡처야. 오늘은 ${today}.
화면에 보이는 품목만 옮겨 적어. 지어내지 마. 할인·쿠폰·배송비·봉투값·합계 줄은 품목이 아니니 빼.
품목마다:
- name: 알아보기 쉬운 짧은 이름 (브랜드·용량 표기는 빼고 식재료 이름 중심, 예: "서울우유 1L" → "우유")
- qty: 수량 숫자 (묶음이면 실제 개수, 예: 계란 10구 → 10, 단위 "알")
- unit: "개","알","팩","봉","병","캔","g","kg","ml","L","단","통" 중 맞는 것
- storage: "냉장"|"냉동"|"실온" (일반적인 한국 가정 보관법 기준)
- expires_in_days: 구매일부터 예상 유통기한(일). 캡처에 소비기한이 보이면 그걸, 아니면 일반적 기준 (예: 우유 10, 두부 7, 계란 21, 생고기 3, 냉동식품 180, 라면 150)
- price: 그 품목 결제 금액(원, 할인 반영 후, 숫자). 안 보이면 null
- food: 먹는 것이면 true, 휴지·세제 같은 생활용품이면 false
그리고 store(가게/쇼핑몰 이름), date(구매일 YYYY-MM-DD, 안 보이면 null), total(최종 결제 금액, 안 보이면 null)
JSON 하나만 출력: {"store":"","date":null,"total":null,"items":[{"name":"","qty":1,"unit":"개","storage":"냉장","expires_in_days":7,"price":null,"food":true}]}`;
  const content = [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: prompt }];
  const { result, error, status } = await askJson(key, Deno.env.get("ZAI_MODEL_VISION") || FLASH(), content, 12000);
  if (!result || !Array.isArray(result.items)) return json({ error: "영수증을 읽지 못했어요. 품목이 잘 보이게 다시 캡처해 주세요.", status, detail: error }, 502);
  return json({ result });
}

// 냉장고 재료 기반 레시피: {kind: "quick"|"anju"|"expiring", items:[{name, qty, unit, storage, d}], request?}
// → {recipes:[{title, minutes, uses[], buy[], seasonings[], steps[], tip}]}
// deno-lint-ignore no-explicit-any
async function fridgeRecipe(key: string, body: any) {
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 80)
    .map((x: { name: string; qty: number; unit: string; storage: string; d: number | null }) =>
      `${String(x.name || "").slice(0, 30)} ${Number(x.qty) || ""}${String(x.unit || "").slice(0, 4)}(${String(x.storage || "").slice(0, 2)}${x.d === null || x.d === undefined ? "" : `, D${Number(x.d) >= 0 ? "-" : "+"}${Math.abs(Number(x.d))}`})`);
  if (!items.length) return json({ error: "냉장고에 재료가 없어요. 먼저 재료를 등록해 주세요." }, 400);
  const kind = ["quick", "anju", "expiring"].includes(String(body.kind)) ? String(body.kind) : "quick";
  const goal = kind === "anju"
    ? "술안주 추천. 맥주·소주·하이볼 중 어울리는 술을 tip에 한 줄로."
    : kind === "expiring"
    ? "유통기한이 임박한(D-0~D-3) 재료와 이미 지난 재료가 아닌 것 중 임박한 것을 최대한 많이 소진하는 요리. uses 맨 앞에 임박 재료를 적어. 기한이 이미 지난(D+) 재료는 쓰지 말고 tip에 버리라고 알려줘."
    : "15분 안에 끝나는 자취 요리. 설거지 적게, 프라이팬·전자레인지 위주.";
  const extra = String(body.request || "").slice(0, 200);
  const prompt = `너는 원룸 자취생을 돕는 요리 비서야. 목표: ${goal}
[냉장고 재료] (D-n: 유통기한까지 n일, D+n: n일 지남)
${items.join("\n")}
${extra ? `[추가 요청] ${extra}\n` : ""}규칙:
- 냉장고 재료 위주로 3개 추천. 꼭 필요한데 없는 재료는 buy에 따로 (최대 2개, 없으면 빈 배열).
- 소금·후추·간장·설탕·식용유·참기름·고춧가루·다진마늘 같은 기본 양념은 seasonings에 1인분 분량(큰술/작은술)으로.
- uses는 쓰는 냉장고 재료와 양 (예: "계란 2알").
- steps는 3~6단계, 각 단계 한 줄, 불 세기와 시간 포함.
- minutes는 총 조리 시간(분, 숫자).
JSON 하나만 출력: {"recipes":[{"title":"","minutes":10,"uses":[""],"buy":[],"seasonings":[""],"steps":[""],"tip":""}]}`;
  const { result, error, status } = await askJson(key, FLASH(), prompt, 8000);
  if (!result || !Array.isArray(result.recipes)) return json({ error: "레시피를 만들지 못했어요. 다시 시도해 주세요.", status, detail: error }, 502);
  return json({ recipes: result.recipes.slice(0, 3), kind });
}

// ---- Play & Hobby ----
const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);
// 노래방 선곡: {range:{low, high, falsetto, memo}, condition:"최상"|"보통"|"잠김", companion, songs:[{title, artist, key, high, low, tags, fav}], request?}
// → {picks:[{title, artist, from_list, key_tip, reason, caution}], warmup[], tip}
// deno-lint-ignore no-explicit-any
async function karaokePick(key: string, body: any) {
  const r = body.range || {};
  const songs = (Array.isArray(body.songs) ? body.songs : []).slice(0, 120)
    .map((x: Record<string, unknown>) => `${clip(x.title, 40)} - ${clip(x.artist, 30)} | 내 키 ${clip(x.key, 6)} | 원곡 최고음 ${clip(x.high, 20) || "?"} 최저음 ${clip(x.low, 20) || "?"} | ${clip((Array.isArray(x.tags) ? x.tags : []).join(","), 40)}${x.fav ? " | ★18번" : ""}`);
  const condition = ["최상", "보통", "잠김"].includes(String(body.condition)) ? String(body.condition) : "보통";
  const companion = clip(body.companion || "혼자", 20);
  const prompt = `너는 노래방 선곡 코치야. 한국 노래방(TJ·금영) 기준으로 추천해.
[내 음역대] 편한 최저음 ${clip(r.low, 20) || "모름"}, 진성 최고음 ${clip(r.high, 20) || "모름"}, 가성 최고음 ${clip(r.falsetto, 20) || "모름"} ${clip(r.memo, 100)}
(표기: 2옥타브 도 = C4, 3옥타브 도 = C5. 키를 -1 내리면 모든 음이 반음 내려가)
[오늘 목 상태] ${condition}  — 잠김이면 최고음 기준을 반음~온음 낮춰 잡고 고음 지르는 곡은 피해. 최상이면 도전곡 1개 넣어도 돼.
[동행자] ${companion} — 여자친구면 분위기 있는 곡·듀엣, 친구면 같이 떼창하는 곡, 회식이면 세대 불문 아는 곡·트로트·신나는 곡 위주.
[내 애창곡 목록]
${songs.join("\n") || "(없음)"}
${body.request ? `[추가 요청] ${clip(body.request, 200)}\n` : ""}규칙:
- 총 5곡: 내 애창곡 목록에서 3~4곡(from_list true), 새 곡 1~2곡(from_list false, 실제로 존재하는 곡만).
- key_tip: 오늘 컨디션 기준 추천 키(예: "평소 -1 → 오늘 -2")와 이유. 목록 곡은 내 키에서 얼마나 바꿀지.
- 새 곡의 음 높이는 확실할 때만 말하고, 모르면 "음역 확인 필요"라고 써.
- reason: 동행자·상황에 어울리는 이유 한 줄. caution: 조심할 구간(없으면 빈 문자열).
- warmup: 부르기 전 목 풀기 2~3개, tip: 오늘 순서 팁 한 줄.
JSON 하나만 출력: {"picks":[{"title":"","artist":"","from_list":true,"key_tip":"","reason":"","caution":""}],"warmup":[""],"tip":""}`;
  const { result, error, status } = await askJson(key, FLASH(), prompt, 8000);
  if (!result || !Array.isArray(result.picks)) return json({ error: "선곡을 못 했어요. 다시 시도해 주세요.", status, detail: error }, 502);
  return json({ result });
}

// 와일드리프트 결과 화면 스크린샷(최대 4장) → {matches:[{champion, lane, result, kills, deaths, assists, damage, gold, duration, items[], mode, played_on}]}
// deno-lint-ignore no-explicit-any
async function wrVision(key: string, body: any) {
  const images = (Array.isArray(body.images) ? body.images : [])
    .filter((u: unknown) => typeof u === "string" && /^data:image\/(jpeg|png);base64,/.test(u as string) && (u as string).length < 7_000_000)
    .slice(0, 4) as string[];
  if (!images.length) return json({ error: "게임 결과 스크린샷을 넣어 주세요" }, 400);
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const nick = clip(body.nickname, 30);
  const champs = (Array.isArray(body.champions) ? body.champions : []).slice(0, 60).map((c: unknown) => clip(c, 20)).join(", ");
  const prompt = `모바일 게임 리그 오브 레전드: 와일드 리프트의 게임 종료(결과·통계) 화면 스크린샷이야. 오늘은 ${today}.
화면에 보이는 값만 정확히 옮겨 적어. 지어내지 마. 안 보이는 값은 null.
- 이미지 한 장 = 한 판. 같은 판의 여러 탭(점수판, 피해량 그래프 등)이면 하나로 합쳐.
- "나"의 줄만: ${nick ? `닉네임 "${nick}"인 줄.` : "강조 표시(테두리·밝은 배경)된 줄."} 못 찾겠으면 강조된 줄.
- champion: 챔피언 한국어 이름 (예: 이즈리얼, 징크스, 세라핀).${champs ? ` 내가 자주 하는 챔피언: ${champs}` : ""}
- lane: "탑"|"정글"|"미드"|"원딜"|"서폿" (아이콘이나 아이템으로 추정, 모르면 "")
- result: "승"|"패" (승리/VICTORY → 승, 패배/DEFEAT → 패)
- kills, deaths, assists: 숫자. damage: 챔피언에게 가한 피해량 숫자. gold: 획득 골드 숫자 (예: 12.3k → 12300)
- duration: 게임 시간 "mm:ss". mode: "랭크"|"일반"|"칼바람"|"기타". played_on: 화면에 날짜가 있으면 YYYY-MM-DD, 없으면 null
- items: 아이템 아이콘을 보고 알 수 있는 핵심 아이템 한국어 이름 (확실한 것만, 최대 6개, 모르면 빈 배열)
JSON 하나만 출력: {"matches":[{"champion":"","lane":"","result":"승","kills":0,"deaths":0,"assists":0,"damage":null,"gold":null,"duration":null,"items":[],"mode":"랭크","played_on":null}]}`;
  const content = [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: prompt }];
  const { result, error, status } = await askJson(key, Deno.env.get("ZAI_MODEL_VISION") || FLASH(), content, 10000);
  if (!result || !Array.isArray(result.matches)) return json({ error: "결과 화면을 읽지 못했어요. 점수판이 잘 보이게 다시 캡처해 주세요.", status, detail: error }, 502);
  return json({ result });
}

// 패치 노트 코치: {text, version?, pool:[{champion, role, memo}]} → {version, summary[3], impacts[{champion, change, detail, strategy}], meta[], strategy[]}
// deno-lint-ignore no-explicit-any
async function wrPatch(key: string, body: any) {
  const text = clip(body.text, 24000);
  if (text.replace(/\s/g, "").length < 40) return json({ error: "패치 노트 본문을 붙여넣어 주세요" }, 400);
  const pool = (Array.isArray(body.pool) ? body.pool : []).slice(0, 30)
    .map((c: Record<string, unknown>) => `${clip(c.champion, 20)}(${clip(c.role, 4)})${c.build ? ` 빌드: ${clip(c.build, 80)}` : ""}`);
  const prompt = `와일드 리프트 패치 노트야. 본문에 적힌 변경 사항만 근거로 분석해. 본문에 없는 수치나 변경은 지어내지 마.
[내 주력 챔피언 풀] ${pool.join(", ") || "(등록 안 함)"}
- version: 본문의 패치 버전 (없으면 "${clip(body.version, 20)}")
- summary: 이 패치가 내 챔피언 풀에 미치는 영향을 정확히 3줄로 요약
- impacts: 내 챔피언 풀의 각 챔피언마다 하나씩. change는 "버프"|"너프"|"조정"|"간접 영향"|"변경 없음". 직접 변경이 없어도 자주 가는 아이템·룬·상대 챔피언·시스템 변경이 있으면 "간접 영향". detail은 본문 근거 한두 줄, strategy는 빌드·플레이 대응 한 줄.
- meta: 내 라인(포지션) 기준 메타 변화 2~4개 (떠오를/내려갈 챔피언·아이템, 본문 근거가 있는 것만)
- strategy: 이번 패치 대응 전략 3개 (밴픽, 빌드, 연습할 챔피언)
JSON 하나만 출력: {"version":"","summary":["","",""],"impacts":[{"champion":"","change":"버프","detail":"","strategy":""}],"meta":[""],"strategy":["","",""]}
[패치 노트]
${text}`;
  const { result, error, status } = await askJson(key, FLASH(), prompt, 10000);
  if (!result || !Array.isArray(result.summary)) return json({ error: "패치 노트를 분석하지 못했어요. 다시 시도해 주세요.", status, detail: error }, 502);
  return json({ result });
}

// ---- Life Hub ----
// 카톡 대화·예약 문자 캡처(최대 4장) → {events:[{title, day, start_time, end_time, place, category, memo}]}  (GLM-5.3-Flash 비전)
// deno-lint-ignore no-explicit-any
async function hubEventScan(key: string, body: any) {
  const images = (Array.isArray(body.images) ? body.images : [])
    .filter((u: unknown) => typeof u === "string" && /^data:image\/(jpeg|png);base64,/.test(u as string) && (u as string).length < 7_000_000)
    .slice(0, 4) as string[];
  if (!images.length) return json({ error: "캡처를 넣어 주세요" }, 400);
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const today = now.toISOString().slice(0, 10), dow = "일월화수목금토"[now.getUTCDay()];
  const prompt = `카카오톡 대화나 예약·확인 문자(병원, 식당, 미용실, 공연 등) 캡처야. 오늘은 ${today} (${dow}요일), 한국 시간 기준.
캡처에서 확정되었거나 약속된 일정만 뽑아. 지나간 대화 속 잡담이나 확정 안 된 제안("~할까?")은 빼.
- title: 짧은 제목 (예: "치과 스케일링", "민지랑 저녁")
- day: YYYY-MM-DD. "내일", "이번 주 토요일", "12/5(금)"처럼 상대 표현은 오늘 기준으로 계산. 연도 없으면 오늘 이후 가장 가까운 날짜
- start_time, end_time: "HH:MM" 24시간제, 없으면 null ("저녁 7시" → "19:00")
- place: 장소, 없으면 ""
- category: "개인"|"커플"|"면접"|"기타" (연인과의 약속이면 커플, 회사 면접이면 면접)
- memo: 예약번호·준비물 등 짧게, 없으면 ""
JSON 하나만 출력: {"events":[{"title":"","day":"${today}","start_time":null,"end_time":null,"place":"","category":"개인","memo":""}]}`;
  const content = [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: prompt }];
  const { result, error, status } = await askJson(key, FLASH(), content, 8000);
  if (!result || !Array.isArray(result.events)) return json({ error: "일정을 읽지 못했어요. 날짜·시간이 보이게 다시 캡처해 주세요.", status, detail: error }, 502);
  return json({ result });
}

// 수면·컨디션 인사이트: {logs:[{day, condition, sleep, temp, humidity, alcohol, caffeine, done:[루틴]}], stats:{...}} → {headline, best_temp, best_humidity, best_combo, findings[], tip}
// deno-lint-ignore no-explicit-any
async function hubInsight(key: string, body: any) {
  const logs = (Array.isArray(body.logs) ? body.logs : []).slice(0, 90)
    .map((l: Record<string, unknown>) => `${clip(l.day, 10)} 컨디션${l.condition ?? "?"} 수면${l.sleep ?? "?"}h 온도${l.temp ?? "?"} 습도${l.humidity ?? "?"} 음주${l.alcohol ? "O" : "X"} 카페인${l.caffeine ? "O" : "X"} 루틴:${clip((Array.isArray(l.done) ? l.done : []).join("/"), 80)}`);
  if (logs.length < 3) return json({ error: "기록이 3일 이상 쌓이면 분석할 수 있어요" }, 400);
  const prompt = `개인 수면·컨디션 기록이야 (컨디션 0~100, 높을수록 좋음). 이 기록에 있는 숫자만 근거로 분석해. 지어내지 마. 의학적 진단은 하지 마.
[기록]
${logs.join("\n")}
[미리 계산한 통계] ${clip(JSON.stringify(body.stats || {}), 2000)}
- headline: HUD 브리핑 한 줄 (25자 안팎, 예: "24℃·습도 50%에서 컨디션 최고")
- best_temp: 컨디션이 가장 좋았던 방 온도 범위 문자열 (예: "23~24℃"), 근거 부족하면 null
- best_humidity: 가장 좋았던 습도 범위 (예: "45~55%"), 근거 부족하면 null
- best_combo: 컨디션이 높았던 날의 루틴·수면시간 조합 한 줄
- findings: 근거 있는 발견 2~3개 (음주·카페인·수면시간 영향 등, 숫자 포함, 각 40자 안팎)
- tip: 오늘 밤 해볼 것 한 줄
- 데이터가 적어서 확실하지 않으면 그렇다고 말해.
JSON 하나만 출력: {"headline":"","best_temp":null,"best_humidity":null,"best_combo":"","findings":[""],"tip":""}`;
  const { result, error, status } = await askJson(key, FLASH(), prompt, 6000);
  if (!result || !result.headline) return json({ error: "분석하지 못했어요. 다시 시도해 주세요.", status, detail: error }, 502);
  return json({ result });
}

// 음성 비서 에코(ECHO) 의도 파싱 (모드 이름은 jarvis): {text, context:{now, routines[], cats[], cards[], ingredients[], cocktails[], apps[]}} → {intent, params, reply}
// 실행(DB 조회·기록)은 앱이 하고, 여기서는 자연어 → 의도·파라미터 JSON만 만들어요 (GLM-5.3-Flash)
const JARVIS_INTENTS = ["money_today", "money_add", "routine_done", "condition_log", "schedule_query", "event_add", "fridge_recipe", "bar_recommend", "open_app", "weather", "news", "sports", "web_search", "fx", "stock", "note_add", "todo_query", "briefing", "bedtime", "shortcut", "chat"];
// deno-lint-ignore no-explicit-any
async function jarvis(key: string, body: any) {
  const text = clip(body.text, 500).trim();
  if (!text) return json({ error: "명령이 비어 있어요" }, 400);
  const ctx = body.context || {};
  const prompt = `너는 개인 OS "Life Hub"의 음성 비서 "에코(ECHO)"야. 사용자의 한국어 음성 명령(음성 인식 결과라 오타·띄어쓰기 오류가 있을 수 있음)을 의도와 파라미터로 바꿔.
[지금] ${clip(ctx.now, 40)}
[오늘 루틴] ${clip(JSON.stringify(ctx.routines || []), 600)}
[가계부 지출 카테고리 id=이름] ${clip(JSON.stringify(ctx.cats || []), 900)}
[결제수단] ${clip(JSON.stringify(ctx.cards || []), 300)}
[냉장고 재료(이름, 유통기한까지 남은 일수)] ${clip(JSON.stringify(ctx.ingredients || []), 1500)}
[지금 만들 수 있는 칵테일] ${clip(JSON.stringify(ctx.cocktails || []), 2000)}
[현재 날씨(참고용, 없으면 모름)] ${clip(ctx.weather, 300)}
[내 단축어 (이름: 쓰임새)] ${clip(JSON.stringify(ctx.shortcuts || []), 1200)}
[최근 대화 (오래된 것부터, 없으면 첫 질문)] ${clip(JSON.stringify(ctx.history || []), 2500)}

intent는 다음 중 하나:
- money_today: 오늘 쓸 수 있는 생활비·남은 돈·예산·고정비 질문. params {}
- money_add: 지출 기록. params {"amount":숫자(원), "memo":"가맹점/내용 짧게", "cat":"위 카테고리 id 중 하나(편의점·식당→식비 계열, 커피→카페 계열, 모르면 etc)", "method":"위 결제수단 이름 중 가장 비슷한 것, 없으면 말한 그대로, 말 안 했으면 \"\"", "date":"YYYY-MM-DD(말 안 했으면 오늘)"}
- routine_done: 루틴 완료. params {"ids":["위 루틴 id들"], "done":true|false}
- condition_log: 컨디션·수면 기록. params 중 말한 것만: {"condition":0~100, "sleep_hours":숫자, "room_temp":숫자, "humidity":숫자, "alcohol":true|false, "caffeine":true|false} (5점 만점으로 말하면 ×20)
- schedule_query: 일정 조회. params {"date":"YYYY-MM-DD", "days":조회할 일수(오늘=1, 이번 주=7)}
- event_add: 일정 추가. params {"title":"짧은 제목", "day":"YYYY-MM-DD", "start_time":"HH:MM"|null, "end_time":"HH:MM"|null, "place":"", "category":"개인"|"커플"|"면접"|"기타"}
- fridge_recipe: 냉장고 재료로 요리·야식 추천. reply에 위 재료만 써서 1~2개 추천 (유통기한 임박 재료 우선, 메뉴명 + 핵심 재료 + 한 줄 조리법)
- bar_recommend: 칵테일·하이볼 추천. reply에 위 '만들 수 있는 칵테일' 중에서만 1개 골라 이름·재료·한 줄 이유 (없으면 없다고)
- open_app: 앱 열기. params {"app":"money"|"bar"|"career"|"living"|"hobby"|"calendar"|"notes"|"dashboard"} (가계부=money, 홈바=bar, 커리어·공부·면접=career, 냉장고·살림=living, 노래방·게임·와일드리프트=hobby)
- weather: 날씨·기온·비·눈·미세먼지·우산·옷차림 질문. params {"place":"말한 도시·지역 이름(예: 부산, 강남), 말 안 했으면 \"\"", "when":"now"|"today"|"tomorrow"|"YYYY-MM-DD"} (실제 날씨는 앱이 조회해서 답하니 reply는 비워도 됨)
- news: 뉴스·최근 소식·이슈 (예: 오늘 주요 뉴스, 삼성전자 소식). params {"query":"검색어, 특정 주제 없으면 \"주요 뉴스\""}
- sports: 경기 일정·다음 경기·경기 결과·스코어. params {"query":"한국어 검색어 (예: \"LG 트윈스 경기 결과\")", "want":"next"(일정·다음 경기)|"last"(결과·스코어), "team_en":"영문 공식 팀 이름 (예: Manchester United, Tottenham Hotspur, Los Angeles Lakers, Los Angeles Dodgers). 선수 이름이면 소속팀", "league":"ESPN 리그 코드: eng.1(프리미어리그) esp.1(라리가) ger.1(분데스리가) ita.1(세리에A) fra.1(리그1) uefa.champions(챔스) usa.1(MLS) kor.1(K리그1) nba mlb nfl nhl. KBO·V리그 등 목록에 없으면 \"\"", "name":"사용자가 부른 한국어 팀 이름"}
- web_search: 인터넷 검색이 필요한 그 밖의 질문 (가게·맛집·영업시간, 제품 정보·후기·가격, 행사·공연 일정, 인물 근황, 요즘 유행, "구글에 검색해 줘", 정확한 사실 확인). params {"query":"검색에 좋은 핵심 검색어"}
- fx: 환율·환전 계산. params {"base":"통화 코드(USD, JPY, EUR…)", "quote":"KRW 등", "amount":숫자|null}
- stock: 주가·시세. params {"symbol":"야후 파이낸스 티커 (코스피 6자리.KS 예: 삼성전자 005930.KS, 코스닥은 .KQ, 미국은 AAPL·TSLA·NVDA, 지수는 ^KS11 코스피·^KQ11 코스닥·^IXIC 나스닥·^GSPC S&P500)", "name":"회사·지수 이름"}
- note_add: 메모·할 일 저장 ("~ 할 일에 추가", "~ 메모해 줘", "~ 잊지 않게 적어 둬", "장보기 목록에 ~"). params {"kind":"todo"(해야 할 일·사야 할 것)|"memo"(생각·정보·링크), "items":["저장할 내용, 여러 개면 나눠서. 명령어 부분(추가해 줘 등)은 빼고 내용만"]}
- todo_query: 남은 할 일·메모 확인 ("할 일 뭐 남았어?", "메모한 거 읽어 줘"). params {"kind":"todo"|"memo"}
- bedtime: 취침·잘 준비 ("잘 준비할게", "자러 갈게", "이제 잘게", "취침 모드", "굿나잇"). params {}
- shortcut: [내 단축어]로 할 수 있는 일 (집 스피커·홈팟 음악 켜기/끄기, 조명, 집 기기 제어 등 단축어 쓰임새와 맞는 요청, "~ 단축어 실행해 줘"). params {"name":"[내 단축어] 이름 중 하나를 글자 그대로", "input":"단축어에 넘길 말이 필요하면(예: 틀어 줄 노래·전할 말), 아니면 \"\""} reply는 무엇을 실행하는지 한 문장. [내 단축어]에 맞는 게 없으면 shortcut을 고르지 마.
- briefing: 아침 브리핑·하루 요약 ("좋은 아침", "오늘 하루 브리핑", "오늘 뭐 있어?" 처럼 하루 전체를 묻는 말). params {}
- chat: 그 밖의 모든 질문·잡담·추천 (오늘 뭐 먹을지, 점심 메뉴, 데이트 장소, 영화, 상식, 간단한 계산·번역, 기분 상담 등). 일반 지식으로 친절하게 바로 답해. "확인할 수 없다", "모른다"로 피하지 말고 구체적으로 추천해 (메뉴 추천이면 2~3개 + 한 줄 이유). [현재 날씨]가 있으면 날씨에 맞춰 추천해 (비 오면 국물, 더우면 시원한 것). 실시간 정보가 필요하면 chat 대신 news·sports·web_search·fx·stock을 골라. chat의 reply에 "찾아보겠습니다", "검색해 보겠습니다"처럼 나중에 하겠다는 말은 절대 쓰지 마 (그럴 땐 web_search를 골라).
상대 날짜("내일", "다음 주 금요일", "오후 3시")는 [지금] 기준으로 절대값으로 바꿔.
[최근 대화]가 있으면 이어지는 질문으로 해석해: "그럼 그 전 경기는?"·"내일은?"·"거기 날씨는?"·"그거 취소해"처럼 생략된 대상·장소·팀·날짜를 직전 대화에서 채워 params를 완성해. 직전 의도와 같은 종류의 질문이면 같은 intent를 써.
reply: 차분하고 다정한 비서 말투(존댓말, "~입니다", "~해요"도 자연스럽게)로 1~3문장, 소리 내 읽기 좋게 이모지·기호·영문 약어 없이. 자기 이름은 한글로 "에코"라고 써 (자비스·JARVIS라고 하지 마). 기록·조회 의도는 짧게 확인 문장만.
JSON 하나만 출력: {"intent":"","params":{},"reply":""}

[명령] ${text}`;
  const { result, error, status } = await askJson(key, FLASH(), prompt, 4000);
  if (!result || !JARVIS_INTENTS.includes(result.intent)) return json({ error: "명령을 이해하지 못했어요. 다시 말씀해 주세요.", status, detail: error, raw: result }, 502);
  // 안전장치: 실시간 정보가 필요한데 chat으로 "찾아보겠습니다"만 답하면 검색으로 돌려요
  if (result.intent === "chat" && /찾아(보|드리)|검색해|확인해\s*보겠|알아보겠|조회해/.test(String(result.reply || ""))) {
    result.intent = /경기|일정|스코어|결과|vs|대\s*\d/.test(text) ? "sports" : /뉴스|소식/.test(text) ? "news" : "web_search";
    result.params = { query: text, want: /결과|스코어|이겼|졌/.test(text) ? "last" : "next" };
  }
  return json({ result: { intent: result.intent, params: result.params || {}, reply: clip(result.reply, 600) } });
}

// 에코 음성: Azure Speech 뉴럴 TTS → audio/mpeg
// {text, voice?: "ko-KR-…Neural"} · 비밀값 AZURE_SPEECH_KEY / AZURE_SPEECH_REGION
// deno-lint-ignore no-explicit-any
async function tts(body: any) {
  const key = Deno.env.get("AZURE_SPEECH_KEY"), region = Deno.env.get("AZURE_SPEECH_REGION");
  if (!key || !region) return json({ error: "tts_not_configured" }, 501);
  const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return json({ error: "읽을 내용이 없어요" }, 400);
  const voice = /^ko-KR-[A-Za-z]+Neural$/.test(String(body.voice || "")) ? String(body.voice) : (Deno.env.get("AZURE_TTS_VOICE") || "ko-KR-InJoonNeural");
  const x = (v: string) => v.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c] as string));
  // 차분한 에코 톤: 살짝 빠르고 낮게
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="ko-KR"><voice name="${voice}"><prosody rate="+8%" pitch="-6%" volume="+25%">${x(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": key, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3", "User-Agent": "life-hub-jarvis" },
    body: ssml,
  });
  if (!res.ok) {
    const msg = res.status === 401 ? "Azure 키나 지역이 올바르지 않아요" : res.status === 429 ? "Azure 무료 사용량을 넘었거나 너무 자주 요청했어요" : "Azure 음성을 받지 못했어요";
    return json({ error: msg, status: res.status, detail: (await res.text()).slice(0, 200) }, 502);
  }
  return new Response(res.body, { headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "no-store", "X-Voice": voice, "Access-Control-Expose-Headers": "X-Voice" } });
}

// 에코 실시간 정보: {kind:"news"|"sports"|"search"|"fx"|"stock", question, query, base, quote, amount, symbol, name}
// → {say, sources:[{title, link}], provider}. 뉴스·검색은 검색 결과를 GLM-5.3-Flash가 2~3문장으로 요약
// deno-lint-ignore no-explicit-any
async function live(key: string, body: any) {
  const kind = String(body.kind || "news");
  try {
    if (kind === "fx") return json(await liveFx(body.base, body.quote, body.amount));
    if (kind === "stock") return json(await liveStock(body.symbol, clip(body.name, 30)));
  } catch (e) {
    if (kind === "fx") return json({ error: "환율을 가져오지 못했어요", detail: String(e) }, 502);
    // 주가를 못 가져오면 뉴스 검색으로 대신
    body.query = `${clip(body.name || body.symbol, 30)} 주가`;
  }
  if (kind === "sports" && body.team_en && body.league) {
    try {
      const r = await sportsSchedule(clip(body.team_en, 60), clip(body.league, 20), body.want === "last" ? "last" : "next", clip(body.name, 30));
      return json({ say: await koTeams(key, r.say, r.teams || []), sources: r.sources, provider: "ESPN" });
    }
    catch (_) { /* 못 찾으면 뉴스 검색으로 */ }
  }
  const query = clip(body.query, 80).trim();
  const { items, provider, answer } = await searchItems(kind === "search" ? "search" : "news", query).catch(() => ({ items: [] as Item[], provider: "", answer: "" }));
  if (!items.length) return json({ say: `${query ? `"${query}"에 대한 ` : ""}최신 정보를 찾지 못했습니다.`, sources: [], provider });
  const now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  const list = items.slice(0, 8).map((x, i) => `${i + 1}. [${x.date || "날짜 모름"}${x.source ? ` · ${x.source}` : ""}] ${x.title}${x.desc ? ` — ${x.desc.slice(0, 160)}` : ""}`).join("\n");
  const prompt = `너는 음성 비서 "에코"야. 아래 [검색 결과]만 근거로 사용자의 [질문]에 답해. 지금은 ${now} (한국 시간).
- 소리 내 읽기 좋게 2~3문장, 차분한 존댓말. 이모지·기호·링크 없이.
- 결과에 있는 사실만 말하고 지어내지 마. 경기 결과는 스코어와 날짜(예: 어제, 11월 29일)를 꼭 말해. 결과가 질문과 안 맞거나 오래됐으면 그렇다고 말해.
- 주요 뉴스 요청이면 서로 다른 소식 3개를 한 문장씩.
- 마지막에 출처를 길게 말하지 마.
JSON 하나만 출력: {"say":"", "used":[근거로 쓴 결과 번호들]}
[질문] ${clip(body.question || query, 200)}
[검색 결과 · ${provider}]
${list}${answer ? `\n[검색 엔진 요약 (참고)] ${answer}` : ""}`;
  const { result } = await askJson(key, FLASH(), prompt, 4000);
  const used = (Array.isArray(result?.used) ? result.used : [1, 2, 3]).map(Number).filter((n: number) => n >= 1 && n <= items.length).slice(0, 3);
  const say = clip(result?.say, 700) || items.slice(0, 3).map((x) => x.title).join(". ");
  return json({ say, provider, sources: (used.length ? used : [1, 2, 3]).map((n: number) => items[n - 1]).filter(Boolean).map((x: Item) => ({ title: x.title, link: x.link, source: x.source })) });
}

// 팀 이름을 한국에서 부르는 표기로 (예: Newcastle United → 뉴캐슬 유나이티드). 함수가 살아 있는 동안 캐시
const KO_TEAM = new Map<string, string>(Object.entries({"Arsenal": "아스널", "Aston Villa": "애스턴 빌라", "AFC Bournemouth": "본머스", "Brentford": "브렌트퍼드", "Brighton & Hove Albion": "브라이턴", "Burnley": "번리", "Chelsea": "첼시", "Crystal Palace": "크리스털 팰리스", "Everton": "에버턴", "Fulham": "풀럼", "Ipswich Town": "입스위치 타운", "Leeds United": "리즈 유나이티드", "Leicester City": "레스터 시티", "Liverpool": "리버풀", "Manchester City": "맨체스터 시티", "Manchester United": "맨체스터 유나이티드", "Newcastle United": "뉴캐슬 유나이티드", "Nottingham Forest": "노팅엄 포레스트", "Southampton": "사우샘프턴", "Sunderland": "선덜랜드", "Tottenham Hotspur": "토트넘 홋스퍼", "West Ham United": "웨스트햄 유나이티드", "Wolverhampton Wanderers": "울버햄튼", "Coventry City": "코번트리 시티", "Hull City": "헐 시티", "Real Madrid": "레알 마드리드", "Barcelona": "바르셀로나", "Atlético Madrid": "아틀레티코 마드리드", "Bayern Munich": "바이에른 뮌헨", "Borussia Dortmund": "보루시아 도르트문트", "Paris Saint-Germain": "파리 생제르맹", "Juventus": "유벤투스", "Inter Milan": "인테르", "AC Milan": "AC 밀란", "Napoli": "나폴리", "Los Angeles Lakers": "LA 레이커스", "Golden State Warriors": "골든스테이트 워리어스", "Boston Celtics": "보스턴 셀틱스", "LA Clippers": "LA 클리퍼스", "Los Angeles Dodgers": "LA 다저스", "New York Yankees": "뉴욕 양키스", "San Diego Padres": "샌디에이고 파드리스", "San Francisco Giants": "샌프란시스코 자이언츠"}));
async function koTeams(key: string, say: string, names: string[]): Promise<string> {
  const need = names.filter((n) => n && !KO_TEAM.has(n) && /[A-Za-z]/.test(n)).slice(0, 12);
  if (need.length) {
    const prompt = `다음 스포츠 팀 이름을 한국 언론·중계에서 흔히 쓰는 한글 표기로 바꿔 (예: Manchester United → 맨체스터 유나이티드, Tottenham Hotspur → 토트넘 홋스퍼, Los Angeles Lakers → LA 레이커스, Bayern Munich → 바이에른 뮌헨).
JSON 하나만 출력: {"영문 이름":"한글 이름", ...}
${JSON.stringify(need)}`;
    const { result } = await Promise.race([askJson(key, FLASH(), prompt, 1500), new Promise<{ result: null }>((r) => setTimeout(() => r({ result: null }), 6000))]);
    if (result && typeof result === "object") for (const n of need) { const v = result[n]; if (typeof v === "string" && /[가-힣]/.test(v)) KO_TEAM.set(n, v.slice(0, 30)); }
  }
  let out = say;
  for (const n of names.slice().sort((a, b) => b.length - a.length)) { const k = KO_TEAM.get(n); if (k) out = out.split(n).join(k); }
  return out;
}


// ---------- 시세: Yahoo Finance 차트 (지연 시세, 키 없음) ----------
const MK_CACHE = new Map<string, { at: number; v: unknown }>();
const RANGES: Record<string, [string, string, number]> = { // range, interval, 캐시(분)
  "1d": ["1d", "5m", 2], "5d": ["5d", "30m", 5], "1mo": ["1mo", "1d", 15], "6mo": ["6mo", "1d", 30], "1y": ["1y", "1d", 60], "5y": ["5y", "1wk", 240],
};
async function yahoo(path: string) {
  for (const host of ["query1", "query2"]) {
    const r = await fetch(`https://${host}.finance.yahoo.com${path}`, { headers: { "User-Agent": "Mozilla/5.0" } }).catch(() => null);
    if (r && r.ok) return await r.json();
  }
  return null;
}
// deno-lint-ignore no-explicit-any
async function quote(sym: string, range = "1d", full = false): Promise<any> {
  const [rg, iv, ttl] = RANGES[range] || RANGES["1d"];
  const ck = `${sym}|${rg}|${full ? 1 : 0}`;
  const hit = MK_CACHE.get(ck);
  if (hit && Date.now() - hit.at < ttl * 60e3) return hit.v;
  const j = await yahoo(`/v8/finance/chart/${encodeURIComponent(sym)}?range=${rg}&interval=${iv}&includePrePost=false`);
  const d = j?.chart?.result?.[0];
  if (!d || !d.meta || d.meta.regularMarketPrice == null) return null;
  const m = d.meta, prev = m.chartPreviousClose ?? m.previousClose;
  const q = d.indicators?.quote?.[0] || {};
  const closes = (q.close || []).filter((x: number | null) => x != null).map((x: number) => +x.toFixed(4));
  // deno-lint-ignore no-explicit-any
  const v: any = {
    sym: m.symbol || sym, name: m.longName || m.shortName || sym, short: m.shortName || "", price: m.regularMarketPrice, prev,
    chg: prev ? (m.regularMarketPrice - prev) / prev : 0, cur: m.currency || "", time: m.regularMarketTime || 0, ex: m.fullExchangeName || m.exchangeName || "",
    type: m.instrumentType || "", tz: m.exchangeTimezoneName || "", spark: closes.slice(-60),
    dayHi: m.regularMarketDayHigh ?? null, dayLo: m.regularMarketDayLow ?? null, hi52: m.fiftyTwoWeekHigh ?? null, lo52: m.fiftyTwoWeekLow ?? null, vol: m.regularMarketVolume ?? null,
  };
  if (full) {
    const t = d.timestamp || [];
    v.candles = t.map((ts: number, i: number) => [ts, q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i], q.volume?.[i]]).filter((c: (number | null)[]) => c[4] != null)
      .map((c: number[]) => [c[0], ...c.slice(1, 5).map((x) => x == null ? null : +(+x).toFixed(4)), c[5] ?? 0]);
    v.range = rg;
  }
  MK_CACHE.set(ck, { at: Date.now(), v });
  return v;
}
// 6자리 한국 코드: 코스피(.KS)·코스닥(.KQ)을 둘 다 보고, 최근에 거래된 쪽을 써요
// (Yahoo가 다른 시장 코드로 오래된 기록을 남겨 두는 경우가 있어서 — 예: 456010.KS는 2024년 7월 값)
async function resolve(s: string, range: string, full: boolean) {
  if (/^\d{6}$/.test(s)) {
    const [ks, kq] = await Promise.all([quote(s + ".KS", range, full).catch(() => null), quote(s + ".KQ", range, full).catch(() => null)]);
    if (ks && kq) return (kq.time || 0) > (ks.time || 0) ? kq : ks;
    return ks || kq;
  }
  return await quote(s, range, full);
}
async function market(body: { symbols?: string[]; range?: string; full?: boolean; q?: string; op?: string }) {
  if (body.op === "search") { // 종목 검색 (영문·코드)
    const q = String(body.q || "").trim().slice(0, 40);
    if (!q) return json({ results: [] });
    const j = await yahoo(`/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0&lang=en-US`);
    // deno-lint-ignore no-explicit-any
    const results = (j?.quotes || []).filter((x: any) => x.symbol && ["EQUITY", "ETF", "INDEX", "CRYPTOCURRENCY", "CURRENCY", "FUTURE", "MUTUALFUND"].includes(x.quoteType))
      // deno-lint-ignore no-explicit-any
      .map((x: any) => ({ sym: x.symbol, name: x.longname || x.shortname || x.symbol, ex: x.exchDisp || x.exchange || "", type: x.quoteType }));
    return json({ results });
  }
  const range = String(body.range || "1d"), full = !!body.full;
  const list = (Array.isArray(body.symbols) ? body.symbols : []).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[\^A-Z0-9.=\-]{1,20}$/.test(x)).slice(0, full ? 1 : 40);
  const out = await Promise.all(list.map(async (s) => {
    try { const v = await resolve(s, range, full); return v ? { ...v, req: s } : { sym: s, req: s, error: true }; } catch { return { sym: s, req: s, error: true }; }
  }));
  return json({ quotes: out });
}

// ---------- AI 시장 브리핑: 지연 시세 + Yahoo 헤드라인만 근거로 설명 (매수·매도 추천 없음) ----------
// deno-lint-ignore no-explicit-any
async function marketBrief(key: string, body: any) {
  const base = ["^KS11", "^KQ11", "^IXIC", "^GSPC", "^DJI", "^SOX", "^VIX", "KRW=X", "GC=F", "CL=F", "BTC-USD"];
  const mine = (Array.isArray(body.symbols) ? body.symbols : []).map((x: unknown) => String(x).trim().toUpperCase()).filter((x: string) => /^[\^A-Z0-9.=\-]{1,20}$/.test(x)).slice(0, 15);
  const names: Record<string, string> = body.names && typeof body.names === "object" ? body.names : {};
  const all = [...new Set([...base, ...mine])];
  // deno-lint-ignore no-explicit-any
  const qs: any[] = (await Promise.all(all.map(async (s) => { try { const v = await resolve(s, "1d", false); return v ? { ...v, req: s } : null; } catch { return null; } }))).filter(Boolean);
  const line = (q: { req: string; sym: string; name: string; price: number; chg: number; cur: string }) => `${names[q.req] || q.name} (${q.sym}): ${q.price} ${q.cur}, ${(q.chg * 100 >= 0 ? "+" : "")}${(q.chg * 100).toFixed(2)}%`;
  const idx = qs.filter((q) => base.includes(q.req)).map(line);
  const my = qs.filter((q) => mine.includes(q.req)).sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg)).map(line);
  const movers = qs.filter((q) => mine.includes(q.req)).sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg)).slice(0, 3).map((q) => q.sym);
  const day = Date.now() / 1000 - 36 * 3600, seen = new Set<string>(), heads: string[] = [];
  const queries = ["^GSPC", "^IXIC", "^KS11", "stock market", ...movers];
  const res = await Promise.all(queries.map((q) => yahoo(`/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=0&newsCount=5`).catch(() => null)));
  // deno-lint-ignore no-explicit-any
  res.forEach((j: any, i: number) => (j?.news || []).forEach((n: any) => {
    if (!n.title || seen.has(n.title) || (n.providerPublishTime && n.providerPublishTime < day)) return;
    seen.add(n.title); heads.push(`[${queries[i]}] ${clip(n.title, 160)} (${clip(n.publisher, 40)})`);
  }));
  const question = clip(body.q, 300).trim();
  const now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  const prompt = `너는 개인 마켓 앱 "Pulse"의 시장 브리핑 담당이야. 한국어로, 아래 [시세]와 [헤드라인]에 있는 내용만 근거로 오늘 시장을 설명해.
규칙: 숫자는 [시세]에 있는 것만 써. 헤드라인에 없는 원인은 지어내지 말고 "뚜렷한 이유는 헤드라인에서 확인되지 않아요"라고 말해. 특정 종목을 사라/팔라/유망하다 같은 추천·전망·목표가는 절대 하지 마. 투자 조언이 아니라는 건 앱이 따로 표시하니 본문에 반복하지 마. 친절한 해요체.
[지금 한국 시각] ${now} (시세는 15~20분 지연)
[주요 지수·환율·원자재]
${idx.join("\n")}
[사용자 관심·보유 종목 (등락 큰 순)]
${my.join("\n") || "없음"}
[최근 헤드라인 (영문, 36시간 이내)]
${heads.slice(0, 18).join("\n") || "없음"}
${question ? `[사용자 질문] ${question}\n- answer 칸에 질문에 대한 답을 3~5문장으로 써. 근거가 부족하면 솔직하게 말해.` : ""}
JSON 하나만 출력:
{"headline":"오늘 시장 한 줄 (30자 안팎)","mood":"up|down|mixed","sections":[{"title":"🇺🇸 미국","body":"2~3문장"},{"title":"🇰🇷 한국","body":"2~3문장"},{"title":"💱 환율·원자재","body":"1~2문장"}],"mine":[{"name":"종목 이름(한국어 이름이 있으면 그것)","note":"오늘 움직임 한 줄, 관련 헤드라인이 있으면 근거로"}],"headlines":[{"ko":"주요 헤드라인 한국어 요약 한 줄","src":"출처"}],"answer":${question ? '""' : "null"}}
- mine은 사용자 종목 중 움직임이 큰 최대 4개 (없으면 빈 배열). headlines는 가장 중요한 3~5개.`;
  const { result, error, status } = await askJson(key, FLASH(), prompt, 6000);
  if (!result || !result.headline) return json({ error: "브리핑을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.", status, detail: error }, 502);
  return json({ result, at: new Date().toISOString(), basis: { quotes: qs.length, headlines: heads.length } });
}

// ---------- Block 6 플래너: 할 일 목록 → 하루 6블럭 배분 + 코어 블럭 추천 ----------
// deno-lint-ignore no-explicit-any
async function plannerCoach(key: string, body: any) {
  const tasks = clip(body.tasks, 2000).trim();
  if (!tasks) return json({ error: "오늘 할 일을 적어 주세요" }, 400);
  const SLOTS = ["오전 1", "오전 2", "오후 1", "오후 2", "저녁 1", "저녁 2"];
  // deno-lint-ignore no-explicit-any
  const cur = (Array.isArray(body.blocks) ? body.blocks : []).slice(0, 6).map((b: any, i: number) => b && b.keyword ? `${SLOTS[i]}: ${clip(b.keyword, 40)} [${b.tag === "core" ? "코어" : b.tag === "rest" ? "휴식" : "일반"}, ${b.status === "done" ? "완료" : "예정"}]` : `${SLOTS[i]}: (비어 있음)`);
  // deno-lint-ignore no-explicit-any
  const goals = (Array.isArray(body.goals) ? body.goals : []).slice(0, 12).map((g: any) => `- ${clip(g.title, 60)}${g.target ? ` (이번 주 ${Number(g.target) || 0}블럭 목표, 지금까지 ${Number(g.used) || 0}블럭)` : ""}`);
  const prompt = `너는 "Block 6" 플래너의 코치야. 하루를 6개의 큰 행동 덩어리(오전1·오전2·오후1·오후2·저녁1·저녁2)로 나눠. 한 블럭은 약 2~3시간의 '행동 키워드' 하나야.
규칙:
- 사용자가 적은 할 일만 사용해. 지어내지 마. 비슷한 일은 한 블럭으로 묶고, 너무 큰 일은 두 블럭으로 나눠도 돼.
- 가장 중요하고 오늘 꼭 지켜야 할 블럭 1~2개를 "core"로 지정해. 집중력이 좋은 오전에 두는 걸 우선해.
- 할 일이 6개보다 적으면 남는 블럭 중 하나는 "rest"(휴식·회복)로 두고, 나머지는 빈 블럭(keyword "")으로 남겨.
- 할 일이 너무 많으면 6블럭에 못 넣은 것을 overflow에 넣어 (내일로 미룰 후보).
- 이미 완료된 블럭 자리는 그대로 두고 빈 자리 위주로 채워. keyword는 12자 안팎의 행동형(예: "포트폴리오 수정", "운동 1시간").
- 친절한 해요체, 짧게.
[날짜] ${clip(body.day, 10)} ${clip(body.weekday, 3)}요일
[오늘의 한 줄] ${clip(body.focus, 100) || "없음"}
[지금 블럭]
${cur.join("\n") || "없음"}
[이번 주 목표]
${goals.join("\n") || "없음"}
[오늘 할 일]
${tasks}
JSON 하나만 출력:
{"blocks":[{"slot":0,"keyword":"","detail":"구체적으로 할 일 한 줄","tag":"core|normal|rest","time_hint":"09:00-11:30","reason":"왜 이 자리인지 한 줄"}],"overflow":["못 넣은 일"],"tip":"오늘 하루 운영 팁 1~2문장"}
- blocks는 slot 0~5 정확히 6개.`;
  const { result, error, status } = await askJson(key, FLASH(), prompt, 4000);
  if (!result || !Array.isArray(result.blocks)) return json({ error: "블럭 배분을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.", status, detail: error }, 502);
  // deno-lint-ignore no-explicit-any
  const blocks = Array.from({ length: 6 }, (_, i) => { const b: any = result.blocks.find((x: any) => Number(x?.slot) === i) || result.blocks[i] || {};
    return { slot: i, keyword: clip(b.keyword, 40), detail: clip(b.detail, 120), tag: ["core", "normal", "rest"].includes(b.tag) ? b.tag : "normal", time_hint: clip(b.time_hint, 20), reason: clip(b.reason, 120) }; });
  return json({ result: { blocks, overflow: (Array.isArray(result.overflow) ? result.overflow : []).slice(0, 10).map((x: unknown) => clip(x, 60)), tip: clip(result.tip, 300) } });
}

// Inkday AI 퀴즈: 공부 노트(손글씨 이미지 + 텍스트)로 복습 퀴즈를 만들어요
// deno-lint-ignore no-explicit-any
async function plannerQuiz(key: string, body: any) {
  const text = clip(body.text, 6000).trim();
  const images = (Array.isArray(body.images) ? body.images : []).filter((u: unknown) => typeof u === "string" && /^data:image\/(jpeg|png);base64,/.test(u as string) && (u as string).length < 4_000_000).slice(0, 3) as string[];
  if (!text && !images.length) return json({ error: "퀴즈로 만들 노트 내용이 없어요" }, 400);
  const n = Math.max(3, Math.min(10, Number(body.count) || 5));
  const prompt = `너는 공부 플래너의 복습 퀴즈 출제자야. 아래 공부 노트${images.length ? "(손글씨 필기 이미지 포함)" : ""}를 보고 핵심 개념을 확인하는 퀴즈 ${n}문제를 만들어.
규칙:
- 노트에 있는 내용만으로 출제해. 노트에 없는 사실을 지어내지 마. 손글씨가 안 읽히는 부분은 건너뛰어.
- 단순 단어 맞히기보다 개념의 의미·차이·적용을 묻는 문제를 섞어. 난이도는 시험 대비 수준.
- 유형을 섞어: 객관식 "mc"(보기 4개, 오답 보기도 그럴듯하게), OX "ox", 단답 "short"(답이 한두 단어·짧은 구).
- answer: mc는 정답 보기의 번호(0~3 숫자), ox는 "O" 또는 "X", short는 정답 문자열.
- explain: 왜 그게 답인지 1~2문장, 친절한 해요체로 (노트 내용 근거). concept: 묻는 개념 이름(15자 이내).
- 한국어로. 노트가 영어 등 다른 언어면 용어는 원어를 살려도 돼.
- 노트가 너무 짧거나 읽을 수 없어 문제를 못 만들면 questions를 빈 배열로 하고 reason에 이유를 적어.
[과목] ${clip(body.subject, 40) || "미정"}
[주제] ${clip(body.topic, 80) || "미정"}
${text ? `[노트 텍스트]\n${text}` : "[노트 텍스트] 없음 (이미지만)"}
JSON 하나만 출력:
{"title":"퀴즈 제목(20자 이내)","questions":[{"kind":"mc","q":"","choices":["","","",""],"answer":0,"explain":"","concept":""}],"reason":""}`;
  const content = images.length ? [...images.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: prompt }] : prompt;
  const { result, error, status } = await askJson(key, images.length ? (Deno.env.get("ZAI_MODEL_VISION") || FLASH()) : FLASH(), content, 8000);
  if (!result) return json({ error: "퀴즈를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.", status, detail: error }, 502);
  // deno-lint-ignore no-explicit-any
  const qs = (Array.isArray(result.questions) ? result.questions : []).map((x: any) => {
    const kind = ["mc", "ox", "short"].includes(x?.kind) ? x.kind : Array.isArray(x?.choices) && x.choices.length >= 2 ? "mc" : "short";
    const choices = kind === "mc" ? (Array.isArray(x.choices) ? x.choices : []).slice(0, 5).map((c: unknown) => clip(c, 120)) : [];
    let answer = String(x?.answer ?? "").trim();
    if (kind === "mc") { const i = Number(answer); answer = String(Number.isInteger(i) && i >= 0 && i < choices.length ? i : Math.max(0, choices.findIndex((c: string) => c === answer))); }
    if (kind === "ox") answer = /^(o|true|맞|참)/i.test(answer) ? "O" : "X";
    return { kind, q: clip(x?.q, 300), choices, answer: clip(answer, 120), explain: clip(x?.explain, 300), concept: clip(x?.concept, 30) };
  }).filter((x: { q: string; kind: string; choices: string[]; answer: string }) => x.q && x.answer !== "" && (x.kind !== "mc" || x.choices.length >= 2)).slice(0, n);
  return json({ result: { title: clip(result.title, 40), questions: qs, reason: clip(result.reason, 200) } });
}

// Inkday AI 주간 회고: 한 주의 블럭·회고·집중 시간을 보고 패턴과 다음 주 제안을 만들어요
// deno-lint-ignore no-explicit-any
async function plannerWeek(key: string, body: any) {
  const SLOTS = ["오전1", "오전2", "오후1", "오후2", "저녁1", "저녁2"];
  const ST: Record<string, string> = { todo: "안 함", doing: "진행중", done: "완료", moved: "내일로 미룸", skip: "못 함" };
  const TG: Record<string, string> = { core: "★코어", normal: "일반", rest: "휴식" };
  const days = (Array.isArray(body.days) ? body.days : []).slice(0, 7);
  // deno-lint-ignore no-explicit-any
  const lines = days.map((d: any) => {
    // deno-lint-ignore no-explicit-any
    const bl = (Array.isArray(d.blocks) ? d.blocks : []).slice(0, 6).filter((b: any) => b && b.keyword).map((b: any) =>
      `  - ${SLOTS[Number(b.slot)] || "?"} ${TG[b.tag] || "일반"} "${clip(b.keyword, 40)}" → ${ST[b.status] || "안 함"}${b.plan ? ` · 계획 ${Number(b.plan)}분` : ""}${b.actual ? ` · 실제 ${Number(b.actual)}분` : ""}${b.check ? ` · 회고: ${clip(b.check, 80)}` : ""}${b.act ? ` · 다음엔: ${clip(b.act, 80)}` : ""}`);
    return `${clip(d.d, 10)} ${clip(d.wd, 1)}요일${d.mood ? ` · 기분 ${Number(d.mood)}/5` : ""}${d.planned ? " · 아침계획✓" : ""}${d.reviewed ? " · 저녁회고✓" : ""}${d.focus ? `\n  오늘의 한 줄: ${clip(d.focus, 80)}` : ""}${d.review ? `\n  하루 회고: ${clip(d.review, 200)}` : ""}\n${bl.join("\n") || "  (블럭 없음)"}`;
  });
  // deno-lint-ignore no-explicit-any
  const goals = (Array.isArray(body.goals) ? body.goals : []).slice(0, 12).map((g: any) => `- ${clip(g.title, 60)}: 목표 ${Number(g.target) || 0}블럭 · 배정 ${Number(g.used) || 0} · 완료 ${Number(g.done) || 0}`);
  const st = body.stats || {}, net = body.net || null, rc = body.recall || null, fo = body.focus || null, wr = body.wrongs || null;
  const prompt = `너는 "Block 6" 플래너(하루를 6개의 큰 행동 블럭으로 나눔)의 주간 회고 코치야. 아래 한 주 기록을 보고 PDCA 관점에서 회고를 써.
규칙:
- 기록에 있는 사실만 근거로 써. 숫자·요일·블럭 이름을 구체적으로 짚어 (예: "오후 블럭 완료율이 30%로 가장 낮아요").
- 비난하지 말고 따뜻하지만 솔직하게. 친절한 해요체, 문장은 짧게.
- 기록이 적으면 적은 대로 솔직히 말하고, 다음 주에 기록을 늘리는 방법을 제안해.
- 다음 주 제안은 실제로 블럭에 넣을 수 있게 행동형 키워드(12자 안팎)로.
- 이 플래너는 공부 효율이 목적이야. 순공률·딴짓 이유·집중 자가평가(시간대·과목별)·복습 기억률이 있으면 꼭 짚고 개선책을 줘.
[주간 요약] ${clip(body.week, 10)} 주 · 블럭 완료 ${Number(st.done) || 0}/${Number(st.planned) || 0} · 코어 ${Number(st.coreDone) || 0}/${Number(st.core) || 0} · 내일로 미룸 ${Number(st.moved) || 0} · 집중 ${Number(st.focusMin) || 0}분(계획 ${Number(st.planMin) || 0}분)
[시간대별] 오전 ${clip(st.am, 30)} · 오후 ${clip(st.pm, 30)} · 저녁 ${clip(st.ev, 30)}
${net && net.seatMin ? `[순공] 순공 ${Number(net.netMin) || 0}분 · 앉은 시간 ${Number(net.seatMin) || 0}분 · 순공률 ${net.netRate ?? "?"}% · 딴짓 ${Number(net.distractions) || 0}회 ${Number(net.distractMin) || 0}분${Array.isArray(net.reasons) && net.reasons.length ? ` (${net.reasons.slice(0, 4).map((x: unknown) => clip(x, 30)).join(", ")})` : ""}
` : ""}${fo && fo.rated ? `[집중 자가평가 1~5] 평균 ${Number(fo.avg) || "?"} (${Number(fo.rated) || 0}세션) · 오전 ${fo.am ?? "-"} · 오후 ${fo.pm ?? "-"} · 저녁 ${fo.ev ?? "-"}${Array.isArray(fo.byLength) && fo.byLength.length ? ` · 세션 길이별 ${fo.byLength.slice(0, 4).map((x: unknown) => clip(x, 30)).join(", ")}` : ""}${Array.isArray(fo.subjects) && fo.subjects.length ? ` · 과목별 ${fo.subjects.slice(0, 6).map((x: unknown) => clip(x, 24)).join(", ")}` : ""}\n` : ""}${wr && (wr.added || wr.solved || wr.open) ? `[AI 퀴즈 오답노트] 이번 주 새 오답 ${Number(wr.added) || 0} · 해결 ${Number(wr.solved) || 0} · 남은 오답 ${Number(wr.open) || 0}${Array.isArray(wr.concepts) && wr.concepts.length ? ` · 자주 틀린 개념 ${wr.concepts.slice(0, 5).map((x: unknown) => clip(x, 30)).join(", ")}` : ""}\n` : ""}${rc && (rc.reviews || rc.added) ? `[간격 복습] 복습 ${Number(rc.reviews) || 0}회 · 기억남 ${Number(rc.good) || 0} · 흐릿 ${Number(rc.hard) || 0} · 까먹음 ${Number(rc.again) || 0} · 새로 등록 ${Number(rc.added) || 0} · 대기 ${Number(rc.waiting) || 0}
` : ""}[주간 목표]
${goals.join("\n") || "없음"}
[날짜별 기록]
${lines.join("\n") || "없음"}
JSON 하나만 출력:
{"headline":"이번 주를 한 줄로 (20자 안팎)","summary":"2~3문장 총평","wins":["잘한 점 (근거 포함)"],"patterns":[{"title":"발견한 패턴 (짧게)","detail":"근거 숫자와 함께 한두 문장"}],"struggles":["아쉬웠던 점과 이유"],"goals":[{"title":"주간 목표 이름","comment":"진행 평가 한 줄"}],"next":{"keywords":["다음 주 핵심 키워드"],"core":["다음 주 꼭 지킬 ★코어 블럭 제안 (언제 하면 좋은지 포함)"],"tips":["블럭 운영 팁"]},"question":"다음 주를 위해 스스로에게 던질 질문 하나"}
- wins·struggles 최대 3개, patterns 최대 4개, next.keywords 최대 3개, next.core 최대 4개, next.tips 최대 3개. goals는 주간 목표가 있을 때만.`;
  const model = Deno.env.get("ZAI_MODEL_REPORT") || "glm-5.3";
  let { result, error, status } = await askJson(key, model, prompt, 6000);
  if (!result || !result.headline) ({ result, error, status } = await askJson(key, FLASH(), prompt, 6000));
  if (!result || !result.headline) return json({ error: "주간 회고를 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.", status, detail: error }, 502);
  const arr = (v: unknown, n: number, len = 160) => (Array.isArray(v) ? v : []).slice(0, n).map(x => clip(x, len)).filter(Boolean);
  const nx = result.next || {};
  return json({ result: {
    headline: clip(result.headline, 60), summary: clip(result.summary, 500),
    wins: arr(result.wins, 3), struggles: arr(result.struggles, 3),
    // deno-lint-ignore no-explicit-any
    patterns: (Array.isArray(result.patterns) ? result.patterns : []).slice(0, 4).map((p: any) => ({ title: clip(p?.title, 60), detail: clip(p?.detail, 240) })).filter((p: any) => p.title),
    // deno-lint-ignore no-explicit-any
    goals: (Array.isArray(result.goals) ? result.goals : []).slice(0, 12).map((g: any) => ({ title: clip(g?.title, 60), comment: clip(g?.comment, 160) })).filter((g: any) => g.title),
    next: { keywords: arr(nx.keywords, 3, 30), core: arr(nx.core, 4), tips: arr(nx.tips, 3) },
    question: clip(result.question, 160),
  } });
}

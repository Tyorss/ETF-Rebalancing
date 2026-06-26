"use strict";

const AXIS_MAX = 40;
const HBM_INDEX_ID = "FI00.WLT.HBM";
const NEXT_MONTH = 7;
const EXPIRY_2026 = {
  1: { option: "2026-01-08", future: null, note: "옵션 만기" },
  2: { option: "2026-02-12", future: null, note: "옵션 만기" },
  3: { option: "2026-03-12", future: "2026-03-12", note: "동시만기" },
  4: { option: "2026-04-09", future: null, note: "옵션 만기" },
  5: { option: "2026-05-14", future: null, note: "옵션 만기" },
  6: { option: "2026-06-11", future: "2026-06-11", note: "동시만기" },
  7: { option: "2026-07-09", future: null, note: "옵션 만기" },
  8: { option: "2026-08-13", future: null, note: "옵션 만기" },
  9: { option: "2026-09-10", future: "2026-09-10", note: "동시만기" },
  10: { option: "2026-10-08", future: null, note: "옵션 만기" },
  11: { option: "2026-11-12", future: null, note: "옵션 만기" },
  12: { option: "2026-12-10", future: "2026-12-10", note: "동시만기" },
};
const NEXT_EXPIRY = { label: "7월 옵션 만기", date: EXPIRY_2026[NEXT_MONTH].option };

const STATUS = {
  FIRED: { ko: "수시 트리거 발생", cls: "s-fired" },
  COMMITTEE: { ko: "정량충족·위원회", cls: "s-committee" },
  EXCEEDED: { ko: "월중 30% 초과", cls: "s-exceeded" },
  NEAR: { ko: "근접", cls: "s-near" },
  SAFE: { ko: "리밸런싱 없음", cls: "s-safe" },
  REGULAR: { ko: "정기 제외/정기월", cls: "s-regular" },
};

const RULE_INFO = {
  "FI00.WLT.MSE": {
    regularMonths: [4, 10],
    regularLabel: "4·10월",
    adhocLabel: "매월 말",
    triggerCondition: "월말 T-4~T 5영업일 연속 30% 초과",
    weightReference: "월말 종가 기준",
    regularTarget: "top2_residual_float",
    adhocTarget: "cap30_to_25",
  },
  "FI00.WLT.KSS": {
    regularMonths: [1, 4, 7, 10],
    regularLabel: "1·4·7·10월",
    adhocLabel: "매일 관찰",
    triggerCondition: "3영업일 연속 30% 초과",
    weightReference: "트리거 확정일 종가 기준",
    regularTarget: "top2_fixed_rest_cap15",
    adhocTarget: "cap30_to_25",
    preferredTop2: ["삼성전자", "SK하이닉스"],
  },
  "FI00.WLT.NHS": {
    regularMonths: [6, 12],
    regularLabel: "6·12월",
    adhocLabel: "정기월 제외 매월",
    triggerCondition: "전월말 30% 초과 AND 만기일 30% 초과",
    weightReference: "선물옵션 만기일 종가 기준",
    regularTarget: "float_cap25",
    adhocTarget: "cap30_to_25",
  },
  "FI00.WLT.NMS": {
    regularMonths: [6, 12],
    regularLabel: "6·12월",
    adhocLabel: "5·11월 제외 매월 말",
    triggerCondition: "월말 종가 30% 초과, 위원회 재량",
    weightReference: "월말 종가 기준, T+3 적용",
    regularTarget: "top2_rest_cap25",
    adhocTarget: "cap30_to_27",
  },
  "FI00.WLT.HBM": {
    regularMonths: [3, 6, 9, 12],
    regularLabel: "3·6·9·12월",
    adhocLabel: "매월 말",
    triggerCondition: "월말 D-4~D 5영업일 연속 30% 초과",
    weightReference: "월말 종가 기준",
    regularTarget: "hbm_top3_equal_rest",
    adhocTarget: "cap30_to_25",
  },
  "FI00.WLT.SSC": {
    regularMonths: [6, 12],
    regularLabel: "6·12월",
    adhocLabel: "매월 말, 위원회 검토",
    triggerCondition: "월말 종가 30% 초과 + 위원회 검토",
    weightReference: "월말 직전일 종가 기준",
    regularTarget: "float_cap20",
    adhocTarget: "cap30_to_25",
  },
};

const pct = (x, d = 2) => (x == null || Number.isNaN(x)) ? "—" : `${Number(x).toFixed(d)}%`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const el = (h) => { const t = document.createElement("template"); t.innerHTML = h.trim(); return t.content.firstElementChild; };
const isFired = (m) => ["FIRED", "COMMITTEE"].includes(m.trigger.status);
const bps = (x) => `${x >= 0 ? "+" : ""}${Number(x).toFixed(2)}%p`;
const signedPct = (x) => x == null || !Number.isFinite(x) ? "신규" : `${x >= 0 ? "+" : ""}${Number(x).toFixed(1)}%`;
const comma = (x) => Number(x).toLocaleString("ko-KR");

function dateObj(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function dateIso(d) {
  return d.toISOString().slice(0, 10);
}
function isBday(d) {
  const wd = d.getUTCDay();
  return wd !== 0 && wd !== 6;
}
function addBdays(ymd, n) {
  let d = dateObj(ymd);
  const step = n >= 0 ? 1 : -1;
  let left = Math.abs(n);
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + step);
    if (isBday(d)) left--;
  }
  return dateIso(d);
}
function monthEndBday(year, month) {
  const d = new Date(Date.UTC(year, month, 0));
  while (!isBday(d)) d.setUTCDate(d.getUTCDate() - 1);
  return dateIso(d);
}
function firstBdayNextWeek(ymd) {
  const d = dateObj(ymd);
  const daysToMonday = ((8 - d.getUTCDay()) % 7) || 7;
  d.setUTCDate(d.getUTCDate() + daysToMonday);
  while (!isBday(d)) d.setUTCDate(d.getUTCDate() + 1);
  return dateIso(d);
}

function datePlanFor(indexId, month, kind) {
  const exp = EXPIRY_2026[month];
  const D = exp.option;
  const base = { expiry_option: exp.option, expiry_future: exp.future, expiry_note: exp.note, event_kind: kind };
  if (kind === "regular") {
    if (indexId === "FI00.WLT.MSE") {
      const apply = firstBdayNextWeek(D);
      return { ...base, basis_label: "개편일 D-2 종가", weight_fix_date: addBdays(apply, -2), apply_date: apply };
    }
    if (indexId === "FI00.WLT.KSS") return { ...base, basis_label: "만기 직전일 D-1 종가", weight_fix_date: addBdays(D, -1), apply_date: addBdays(D, 2) };
    if (indexId === "FI00.WLT.NHS") return { ...base, basis_label: "만기 D+2 종가", weight_fix_date: addBdays(D, 2), apply_date: `${addBdays(D, 4)}~${addBdays(D, 5)}` };
    if (indexId === "FI00.WLT.SSC") return { ...base, basis_label: "만기 직전일 D-1 종가", weight_fix_date: addBdays(D, -1), apply_date: addBdays(D, 2) };
    return { ...base, basis_label: "만기일 D 종가", weight_fix_date: D, apply_date: addBdays(D, 2) };
  }
  if (indexId === "FI00.WLT.KSS") return { ...base, basis_label: "트리거 확정일 T 종가", weight_fix_date: "T", apply_date: "T+3" };
  if (indexId === "FI00.WLT.NHS") return { ...base, basis_label: "만기일 D 종가", weight_fix_date: D, apply_date: addBdays(D, 2) };
  const me = monthEndBday(2026, month);
  const offset = indexId === "FI00.WLT.HBM" ? 2 : 3;
  return { ...base, basis_label: "월말 종가", weight_fix_date: me, apply_date: addBdays(me, offset) };
}

function planSummary(plan) {
  if (!plan) return "기준일 확인 필요";
  if (!plan.expiry_option) return "만기일 확인 필요";
  const future = plan.expiry_future ? ` / 선물 ${plan.expiry_future}` : "";
  return `옵션 ${plan.expiry_option}${future} · ${plan.expiry_note}`;
}
function fixSummary(plan) {
  if (!plan) return "확인 필요";
  return `${plan.weight_fix_date || "확정 전"} · ${plan.basis_label || "방법론 기준"}`;
}
function applySummary(plan) {
  if (!plan?.apply_date) return plan?.event_kind === "none" ? "해당 없음" : "확정 전";
  return plan.apply_date;
}
function currentAum(e) {
  return Number(e.current_aum || e.months?.at(-1)?.aum || 0);
}
function monthAum(e, m) {
  return Number(m?.aum || e.current_aum || currentAum(e) || 0);
}
function readAumInput(input, fallback) {
  const v = Number(input?.value);
  return Number.isFinite(v) && v > 0 ? v * 100000000 : fallback;
}
function formatAumInput(aum) {
  return aum ? Math.round(aum / 100000000) : "";
}
function won(x) {
  if (!Number.isFinite(x)) return "—";
  const sign = x > 0 ? "+" : x < 0 ? "-" : "";
  const abs = Math.abs(x);
  if (abs >= 1000000000000) return `${sign}${(abs / 1000000000000).toFixed(2)}조`;
  return `${sign}${(abs / 100000000).toFixed(1)}억`;
}
function adv20Text(x) {
  if (!Number.isFinite(x)) return "거래대금 필요";
  if (x >= 1000) return `${comma(Math.round(x))}%`;
  return `${x.toFixed(1)}%`;
}

async function main() {
  let data;
  try {
    const res = await fetch("data/backtest.json", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    data = await res.json();
  } catch (e) {
    document.getElementById("rows").innerHTML =
      `<div class="err">backtest.json 을 불러오지 못했습니다 (${esc(e.message)}). 정적 서버로 열었는지 확인하세요.</div>`;
    return;
  }
  document.getElementById("meta").innerHTML =
    `월별 리밸런싱 판정 · 생성 <b>${esc(data.generated_at)}</b> · 다음 기준일 <b>${NEXT_EXPIRY.date}</b> (${NEXT_EXPIRY.label})`;
  document.getElementById("ver").textContent = ` · schema ${data.schema_version}`;
  document.getElementById("disc-body").textContent = data.disclaimer_ko || "";

  const strip = document.getElementById("strip");
  strip.className = "legend2";
  strip.innerHTML = [
    `<span class="lg s-regular">정기 리밸런싱 월</span>`,
    `<span class="lg s-fired">수시 리밸런싱 발생</span>`,
    `<span class="lg s-safe">리밸런싱 없음</span>`,
    `<span class="lgnote">우측 예측 비중과 매매대금은 선택 기준일 AUM 기준이며, 20일 평균 거래대금 데이터가 있으면 거래 부담률까지 계산됩니다.</span>`,
  ].join("");

  const rows = document.getElementById("rows");
  rows.innerHTML = "";
  data.etfs.forEach((e) => rows.appendChild(renderCard(e)));
}

function infoFor(e) {
  return RULE_INFO[e.index_id] || {
    regularMonths: [],
    regularLabel: "확인 필요",
    adhocLabel: "확인 필요",
    triggerCondition: e.rule.observation_label || "확인 필요",
    weightReference: "확인 필요",
    regularTarget: "float_cap25",
    adhocTarget: "cap30_to_25",
  };
}

function renderCard(e) {
  const info = infoFor(e);
  const fired = e.months.filter(isFired).length;
  const regularCount = e.months.filter((m) => isRegularMonth(e, m)).length;
  const nextKind = info.regularMonths.includes(NEXT_MONTH) ? "regular" : "adhoc";
  const nextPlan = datePlanFor(e.index_id, NEXT_MONTH, nextKind);
  let selectedMonth = e.months[e.months.length - 1];
  const initialAum = monthAum(e, selectedMonth);
  const card = el(`
    <div class="card">
      <div class="hd">
        <span class="title">${esc(e.etf_name)}</span>
        <span class="spacer"></span>
        <label class="aumctl"><span>AUM</span><input type="number" min="1" step="1" value="${esc(formatAumInput(initialAum))}"><em>억원</em></label>
        <span class="badge ${fired ? "bad" : "ok"}">수시 발생 ${fired}M</span>
        <span class="badge">정기월 ${regularCount}M</span>
      </div>
      <div class="cbody">
        <div class="rulegrid">
          <div><span>정기 리밸런싱 월</span><b>${esc(info.regularLabel)}</b></div>
          <div><span>수시 관찰 월</span><b>${esc(info.adhocLabel)}</b></div>
          <div><span>수시 트리거 조건</span><b>${esc(info.triggerCondition)}</b></div>
          <div><span>다음 옵션/선물 만기</span><b>${esc(planSummary(nextPlan))}</b></div>
          <div><span>비중확정일</span><b>${esc(fixSummary(nextPlan))}</b></div>
          <div><span>적용 기준일</span><b>${esc(applySummary(nextPlan))}</b></div>
        </div>
        <div class="mstrip"></div>
        <div class="detail"></div>
      </div>
    </div>`);
  const strip = card.querySelector(".mstrip");
  const detail = card.querySelector(".detail");
  const aumInput = card.querySelector(".aumctl input");
  const syncAum = (m) => { aumInput.value = formatAumInput(monthAum(e, m)); };
  const redraw = () => showDetail(detail, e, selectedMonth, readAumInput(aumInput, monthAum(e, selectedMonth)));
  aumInput.addEventListener("input", redraw);
  e.months.forEach((m, i) => {
    const mc = renderMonthCard(e, m);
    mc.onclick = () => {
      strip.querySelectorAll(".mcard").forEach((x) => x.classList.remove("sel"));
      mc.classList.add("sel");
      selectedMonth = m;
      syncAum(m);
      redraw();
    };
    strip.appendChild(mc);
    if (i === e.months.length - 1) {
      mc.classList.add("sel");
      selectedMonth = m;
      syncAum(m);
      redraw();
    }
  });
  return card;
}

function isRegularMonth(e, m) {
  return infoFor(e).regularMonths.includes(m.m);
}

function monthJudgement(e, m) {
  const regular = isRegularMonth(e, m);
  const fired = isFired(m);
  if (regular && fired) return { label: "정기 + 수시 조건", cls: "s-fired", kind: "regular" };
  if (regular) return { label: "정기 리밸런싱월", cls: "s-regular", kind: "regular" };
  if (fired) return { label: "수시 트리거 발생", cls: "s-fired", kind: "adhoc" };
  return { label: "리밸런싱 없음", cls: "s-safe", kind: "none" };
}

function renderMonthCard(e, m) {
  const t = m.trigger;
  const j = monthJudgement(e, m);
  const exp = EXPIRY_2026[m.m] || {};
  const basis = m.basis || {};
  const dist = t.distance_pct;
  const distTxt = dist == null ? "—" : (dist >= 0 ? `${dist.toFixed(1)}%p 남음` : `${(-dist).toFixed(1)}%p 초과`);
  const sub = j.kind === "none"
    ? "정기월 아님 · 공식 수시 조건 미충족"
    : j.kind === "regular" ? "정기 목표비중 산정 대상" : "수시 목표비중 산정 대상";
  return el(`
    <div class="mcard ${j.cls}" data-m="${m.m}">
      <div class="mh"><b>${esc(m.label)}</b><span class="mbadge">${esc(j.label)}</span></div>
      <div class="mrow">${esc(sub)}</div>
      <div class="mrow">만기 <b>${esc(exp.option || "—")}</b> · ${esc(exp.note || "")}</div>
      <div class="mrow">기준 <b>${esc(basis.weight_fix_date || m.as_of)}</b> · ${esc(basis.basis_label || "관찰 기준")}</div>
      <div class="mrow">최대 <b>${pct(m.peak)}</b> <span class="mn">${esc(m.peak_name || "")}</span></div>
      <div class="mrow">30%까지 <b>${distTxt}</b> · ${esc(t.margin_period)}</div>
      ${t.note ? `<div class="mnote">${esc(t.note)}</div>` : ""}
    </div>`);
}

function showDetail(host, e, m, aumWon) {
  host.innerHTML = "";
  const latest = e.months[e.months.length - 1] === m;
  const event = buildTargetEvent(e, m, latest);
  const basis = m.basis || {};
  const displayPlan = event.plan || basis;
  const left = [...m.composition].sort((a, b) => b.weight - a.weight).slice(0, 24);
  const right = event.target ? withTradeMetrics(event.target, m.composition, aumWon).slice(0, 24) : null;

  host.appendChild(el(`
    <div>
      <div class="eventline ${event.cls}">
        <b>${esc(event.title)}</b>
        <span>${esc(event.note)}</span>
      </div>
      <div class="datefacts">
        <div><span>옵션/선물 만기</span><b>${esc(planSummary(displayPlan))}</b></div>
        <div><span>비중확정일</span><b>${esc(fixSummary(displayPlan))}</b></div>
        <div><span>적용 기준일</span><b>${esc(applySummary(displayPlan))}</b></div>
        <div><span>AUM 기준</span><b>${esc(m.aum_as_of || m.as_of)} · ${esc(won(aumWon))} (${comma(Math.round(aumWon / 100000000))}억원)</b></div>
      </div>
      <div class="detail-grid">
        <section class="weight-panel">
          <div class="dh">기준 구성종목 비중 <small>${esc(basis.basis_label || "관찰 기준")} · 기준 ${esc(m.as_of)} · KRX 바스켓/proxy · ${left.length}종목</small></div>
          ${renderBars(left, "")}
        </section>
        <section class="weight-panel target-panel">
          <div class="dh">${esc(event.rightTitle)} <small>${esc(event.sourceNote)} · AUM ${esc(won(aumWon))}</small></div>
          ${right ? renderTargetTable(right) : renderNoRebalance(m, event)}
        </section>
      </div>
    </div>`));

  if (e.index_id === HBM_INDEX_ID && event.target) {
    host.appendChild(renderHbmTop3Tool(m, aumWon));
  }
}

function buildTargetEvent(e, m, latest) {
  const info = infoFor(e);
  const j = monthJudgement(e, m);
  const basis = m.basis || {};
  if (j.kind === "regular") {
    return {
      cls: "is-regular",
      title: `${m.label} 정기 리밸런싱 월`,
      rightTitle: "정기 리밸런싱 → 예측 목표 비중",
      note: `${info.regularLabel} 정기월입니다. 비중확정 ${fixSummary(basis)}, 적용 ${applySummary(basis)}.`,
      sourceNote: "현재 구성/유동시총 proxy 기준",
      plan: basis,
      target: computeTarget(e, m, "regular"),
    };
  }
  if (j.kind === "adhoc") {
    return {
      cls: "is-fired",
      title: `${m.label} 수시 리밸런싱 트리거 발생`,
      rightTitle: "수시 리밸런싱 → 예측 목표 비중",
      note: `${info.triggerCondition}. 비중확정 ${fixSummary(basis)}, 적용 ${applySummary(basis)}.`,
      sourceNote: "현재 구성/유동시총 proxy 기준",
      plan: basis,
      target: computeTarget(e, m, "adhoc"),
    };
  }
  if (latest) {
    const nextKind = info.regularMonths.includes(NEXT_MONTH) ? "regular" : "adhoc";
    const nextPlan = datePlanFor(e.index_id, NEXT_MONTH, nextKind);
    const nextName = nextKind === "regular" ? "정기 리밸런싱" : "수시 발생 가정";
    return {
      cls: "is-watch",
      title: `${m.label} 백테스트: 해당 월 리밸런싱 없음`,
      rightTitle: `${NEXT_EXPIRY.label} ${nextName} → 예상 목표 비중`,
      note: `다음 만기 ${NEXT_EXPIRY.date} 기준입니다. 비중확정 ${fixSummary(nextPlan)}, 적용 ${applySummary(nextPlan)}. 아직 확정 전이면 현재 유동시총 proxy 기준이며, 트리거가 없으면 리밸런싱은 없습니다.`,
      sourceNote: "확정 전 · 현재 proxy 기준",
      plan: nextPlan,
      target: computeTarget(e, m, nextKind),
    };
  }
  return {
    cls: "is-none",
    title: `${m.label} 해당 월 리밸런싱 없음`,
    rightTitle: "예측 비중 없음",
    note: "수시 트리거가 발생하지 않았고 정기 리밸런싱 월도 아닙니다.",
    sourceNote: "변경 없음",
    plan: basis,
    target: null,
  };
}

function renderNoRebalance(m, event) {
  return `<div class="no-rebal">
    <b>해당 월 리밸런싱 없음</b>
    <span>${esc(event.note)}</span>
    <small>선택 월: ${esc(m.label)} · 기준 ${esc(m.as_of)}</small>
  </div>`;
}

function renderBars(items, mode) {
  const refs = `<div class="refbox" style="left:104px;right:48px">
      <div class="ref r25" style="left:${25 / AXIS_MAX * 100}%"></div>
      <div class="ref r30" style="left:${30 / AXIS_MAX * 100}%"></div>
    </div>`;
  const rows = items.map((c) => {
    const w = Math.max(0, Math.min(c.weight, AXIS_MAX));
    const cls = mode === "tgt" ? "tgt" : (c.weight > 30 ? "hot" : c.weight >= 27 ? "warm" : "");
    return `<div class="bar-row"><span class="lab">${esc(c.name)}</span>
      <span class="bar-track"><span class="bar-fill ${cls}" style="width:${w / AXIS_MAX * 100}%"></span></span>
      <span class="val">${Number(c.weight).toFixed(2)}%</span></div>`;
  }).join("");
  return `<div class="bars">${rows}${refs}</div>
    <div class="axis" style="padding-left:104px"><span>0%</span><span>25</span><span>30</span><span>${AXIS_MAX}%+</span></div>`;
}

function withTradeMetrics(targetItems, currentItems, aumWon) {
  const current = normalizeItems(currentItems);
  const byName = new Map(current.map((c) => [c.name, c]));
  const rawByName = new Map(currentItems.map((c) => [c.name, c]));
  return targetItems.map((t) => {
    const cur = byName.get(t.name)?.weight || 0;
    const raw = rawByName.get(t.name) || {};
    const delta = t.weight - cur;
    const tradeAmount = Number(aumWon || 0) * delta / 100;
    const adv20 = Number(raw.avg_trading_value_20d);
    return {
      ...t,
      currentWeight: cur,
      deltaWeight: delta,
      deltaRate: cur > 0 ? (delta / cur) * 100 : null,
      tradeAmount,
      avgTradingValue20d: Number.isFinite(adv20) && adv20 > 0 ? adv20 : null,
      adv20Ratio: Number.isFinite(adv20) && adv20 > 0 ? Math.abs(tradeAmount) / adv20 * 100 : null,
    };
  }).sort((a, b) => Math.abs(b.tradeAmount) - Math.abs(a.tradeAmount));
}

function renderTargetTable(items) {
  const hasAdv20 = items.some((c) => Number.isFinite(c.avgTradingValue20d));
  const rows = items.map((c) => {
    const side = c.deltaWeight > 0.005 ? "buy" : c.deltaWeight < -0.005 ? "sell" : "hold";
    const sideTxt = side === "buy" ? "매수" : side === "sell" ? "매도" : "유지";
    return `<tr class="${side}">
      <td><b>${esc(c.name)}</b><small>${c.avgTradingValue20d ? `20D ${won(c.avgTradingValue20d)}` : "20D 거래대금 미연결"}</small></td>
      <td>${pct(c.currentWeight)}</td>
      <td>${pct(c.weight)}</td>
      <td><b>${bps(c.deltaWeight)}</b><small>${signedPct(c.deltaRate)}</small></td>
      <td><b>${sideTxt}</b><small>${won(c.tradeAmount)}</small></td>
      <td><b>${adv20Text(c.adv20Ratio)}</b><small>${c.avgTradingValue20d ? `${won(Math.abs(c.tradeAmount))}/${won(c.avgTradingValue20d)}` : "기준 데이터 없음"}</small></td>
    </tr>`;
  }).join("");
  return `<div class="trade-wrap">
    <table class="trade-table">
      <thead><tr><th>종목</th><th>현재</th><th>목표</th><th>변화율</th><th>예상 매매대금</th><th>20D 거래대금 대비</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
  <div class="trade-note">${hasAdv20
    ? "20D 거래대금 대비는 |예상 매매대금| ÷ 기준일 직전 20거래일 평균 거래대금으로 계산합니다."
    : "현재 원천 데이터에 20일 평균 거래대금이 없어 거래 부담률은 계산 대기 상태입니다."}</div>`;
}

function computeTarget(e, m, kind) {
  const info = infoFor(e);
  const method = kind === "regular" ? info.regularTarget : info.adhocTarget;
  const source = normalizeItems(m.composition);
  let out;
  if (method === "top2_residual_float") out = topNResidual(source, 2, 25, 50);
  else if (method === "top2_fixed_rest_cap15") out = topNResidual(source, 2, 25, 50, 15, info.preferredTop2);
  else if (method === "top2_rest_cap25") out = topNResidual(source, 2, 25, 50, 25);
  else if (method === "float_cap20") out = applyCap(source, 20);
  else if (method === "float_cap25") out = applyCap(source, 25);
  else if (method === "cap30_to_27") out = applyCap(source, 27);
  else if (method === "hbm_top3_equal_rest") out = hbmTop3Equal(source, source.slice(0, 3).map((c) => c.name));
  else out = applyCap(source, 25);
  return out.sort((a, b) => b.weight - a.weight);
}

function normalizeItems(items) {
  const total = items.reduce((s, c) => s + Number(c.weight || 0), 0) || 100;
  return items.map((c) => ({ name: c.name, weight: Number(c.weight || 0) * 100 / total }));
}

function topNResidual(items, n, each, residualBudget, restCap = null, preferred = null) {
  const topNames = preferred
    ? preferred.map((p) => items.find((c) => c.name.includes(p))?.name).filter(Boolean).slice(0, n)
    : [];
  for (const c of items) {
    if (topNames.length >= n) break;
    if (!topNames.includes(c.name)) topNames.push(c.name);
  }
  const top = new Set(topNames);
  let rest = items.filter((c) => !top.has(c.name));
  const restTotal = rest.reduce((s, c) => s + c.weight, 0) || 1;
  rest = rest.map((c) => ({ name: c.name, weight: residualBudget * c.weight / restTotal }));
  if (restCap != null) rest = applyCap(rest, restCap, residualBudget);
  return items.map((c) => top.has(c.name)
    ? { name: c.name, weight: each }
    : { name: c.name, weight: rest.find((r) => r.name === c.name)?.weight || 0 });
}

function hbmTop3Equal(items, topNames) {
  const top = new Set(topNames);
  const restCount = Math.max(1, items.length - top.size);
  const restWeight = 25 / restCount;
  return items.map((c) => ({ name: c.name, weight: top.has(c.name) ? 25 : restWeight }));
}

function applyCap(items, cap, targetTotal = 100) {
  const total = items.reduce((s, c) => s + c.weight, 0) || 1;
  const w = items.map((c) => ({ name: c.name, weight: c.weight * targetTotal / total }));
  for (let iter = 0; iter < 50; iter++) {
    const over = w.filter((c) => c.weight > cap + 1e-9);
    if (!over.length) break;
    const excess = over.reduce((s, c) => s + c.weight - cap, 0);
    over.forEach((c) => { c.weight = cap; });
    const under = w.filter((c) => c.weight < cap - 1e-9 && !over.includes(c));
    const base = under.reduce((s, c) => s + c.weight, 0);
    if (base <= 0) break;
    under.forEach((c) => { c.weight += excess * c.weight / base; });
  }
  return w;
}

function renderHbmTop3Tool(m, aumWon) {
  const source = normalizeItems(m.composition).sort((a, b) => b.weight - a.weight);
  const initialTop3 = source.slice(0, 3).map((c) => c.name);
  const selected = new Set(initialTop3);
  const box = el(`
    <div class="hbm-tool">
      <div class="hbm-head">
        <div>
          <b>ACE TOP3+ TOP3 직접 선택</b>
          <small>subindustry_fics가 비어 있어 공식 후보군 검증 전입니다. 선택한 3종목은 각 25%, 나머지는 잔여 25% 동일가중입니다.</small>
        </div>
        <div class="hbm-actions">
          <button type="button" class="mini reset">월말 상위3</button>
          <button type="button" class="mini clear">비우기</button>
        </div>
      </div>
      <div class="hbm-grid">
        <div class="hbm-picker"></div>
        <div class="hbm-result"></div>
      </div>
    </div>`);
  const picker = box.querySelector(".hbm-picker");
  const result = box.querySelector(".hbm-result");

  function sync() {
    picker.innerHTML = source.map((c, i) => {
      const checked = selected.has(c.name) ? "checked" : "";
      return `<label class="top3-choice ${checked ? "on" : ""}">
        <input type="checkbox" data-name="${esc(c.name)}" ${checked}>
        <span class="rank">${i + 1}</span>
        <span class="nm">${esc(c.name)}</span>
        <span class="wt">${pct(c.weight)}</span>
      </label>`;
    }).join("");
    if (selected.size !== 3) {
      result.innerHTML = `<div class="hbm-empty"><b>${selected.size}/3 선택</b><span>TOP3 세 종목을 선택하면 목표비중이 표시됩니다.</span></div>`;
      return;
    }
    const target = hbmTop3Equal(source, [...selected]).sort((a, b) => b.weight - a.weight);
    result.innerHTML = renderTargetTable(withTradeMetrics(target, m.composition, aumWon));
  }

  picker.addEventListener("change", (ev) => {
    const input = ev.target.closest("input[type='checkbox']");
    if (!input) return;
    const name = input.dataset.name;
    if (input.checked) {
      if (selected.size >= 3) {
        input.checked = false;
        box.classList.remove("shake");
        void box.offsetWidth;
        box.classList.add("shake");
        return;
      }
      selected.add(name);
    } else {
      selected.delete(name);
    }
    sync();
  });
  box.querySelector(".reset").onclick = () => {
    selected.clear();
    initialTop3.forEach((name) => selected.add(name));
    sync();
  };
  box.querySelector(".clear").onclick = () => {
    selected.clear();
    sync();
  };
  sync();
  return box;
}

main();

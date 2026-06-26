"use strict";
const AXIS_MAX = 35; // X축 0~35% 통일

const STATUS_KO = {
  NOT_MET: "정량조건 미충족", WATCH: "트리거 근접(관찰)",
  QUANT_CONDITION_MET: "정량조건 충족", AWAITING_PROVIDER_CONFIRMATION: "위원회/공지 대기",
  ANNOUNCED: "공식 공지 확인", APPLIED: "변경 적용", UNDETERMINED: "판정 불가",
};
const QUALITY_KO = { OFFICIAL: "공식", RECONSTRUCTED: "재구성", PROXY: "추정", MISSING: "미수신" };
const pct = (x, d = 2) => (x === null || x === undefined || Number.isNaN(x)) ? "—" : `${Number(x).toFixed(d)}%`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };

async function main() {
  let data;
  try {
    const res = await fetch("data/dashboard.json", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    data = await res.json();
  } catch (e) {
    document.getElementById("rows").innerHTML =
      `<div class="err">dashboard.json 을 불러오지 못했습니다 (${esc(e.message)}). 정적 서버로 열었는지 확인하세요.</div>`;
    return;
  }
  const gen = data.generator === "seed" ? "시드(실① / ②③ 미수신)" : "ETL";
  document.getElementById("meta").innerHTML =
    `기준 <b>${esc((data.etfs[0]?.dates?.krx_as_of_date) || "—")}</b> · 생성 <b>${esc(data.generated_at)}</b> · 소스 <b>${esc(gen)}</b>`;
  document.getElementById("ver").textContent = ` · schema ${data.schema_version}`;
  document.getElementById("disc-body").textContent = data.disclaimer_ko || "";

  renderStrip(data.etfs);
  const rows = document.getElementById("rows");
  data.etfs.forEach((e) => rows.appendChild(renderCard(e)));
}

function renderStrip(etfs) {
  const strip = document.getElementById("strip");
  etfs.forEach((e) => {
    const b = e.weights.etf_weight_krx;
    const over25 = b ? b.constituents.filter((c) => c.weight > 25).length : null;
    const maxC = e.scenario.max_basket_constituent;
    const fr = b ? b.freshness : "MISSING";
    strip.appendChild(el(`
      <div class="scard">
        <div class="nm">${esc(e.etf_name)}</div>
        <div class="cd">${esc(e.etf_code)} · ${esc(e.index_id)}</div>
        <div class="row"><span>①최대종목</span><b>${maxC ? esc(maxC.name) : "—"} ${pct(e.scenario.max_basket_weight_krx)}</b></div>
        <div class="row"><span>①25%↑ 종목</span><b>${over25 === null ? "—" : over25 + "종"}</b></div>
        <div class="row"><span>다음 비중확정</span><b>${esc(e.calendar.weight_fix.next_date || "—")}</b></div>
        <div class="row"><span>신선도</span><b class="badge ${fr === "FRESH" ? "fresh" : fr === "STALE" ? "stale" : "missing"}">${fr}</b></div>
      </div>`));
  });
}

function renderCard(e) {
  const fr = e.weights.etf_weight_krx ? e.weights.etf_weight_krx.freshness : "MISSING";
  const mapBadge = e.mapping_status === "CONFIRMED" ? "ok" : "warn";
  const card = el(`
    <div class="card">
      <div class="hd">
        <span class="title">${esc(e.etf_name)}</span>
        <span class="idx">${esc(e.etf_code)} · ${esc(e.index_id)} · ${esc(e.methodology_version)} · ${esc(e.methodology.return_type || "")}</span>
        <span class="spacer"></span>
        <span class="badge ${mapBadge}">${esc(e.mapping_status)}</span>
        <span class="badge ${fr === "FRESH" ? "fresh" : fr === "STALE" ? "stale" : "missing"}">KRX ${fr}</span>
      </div>
      <div class="body">
        <div class="col cur"></div>
        <div class="col mid"></div>
        <div class="right"></div>
      </div>
      <details class="evi"><summary>증거·출처 패널</summary><div class="evi-body"></div></details>
    </div>`);
  card.querySelector(".cur").appendChild(renderCurrent(e));
  card.querySelector(".mid").appendChild(renderTarget(e));
  card.querySelector(".right").appendChild(renderRight(e));
  card.querySelector(".evi-body").appendChild(renderEvidence(e));
  return card;
}

function refBox(ceil, axisMax, which) {
  // which: 'current' (25/30/reg/adhoc) | 'target' (25/reg)
  const line = (label, value, cls) => {
    if (value == null) return "";
    const left = Math.min(value / axisMax * 100, 100);
    return `<div class="ref ${cls}" style="left:${left}%" title="${esc(label)} ${value}%"></div>`;
  };
  let r = line("25% 참고", ceil.reference_25, "r25") + line(ceil.regular_label, ceil.regular, "rreg");
  if (which === "current") r += line("30% 트리거", ceil.trigger_30, "r30") + line("수시 후 실링", ceil.adhoc, "radhoc");
  return r;
}

function barList(items, { fillClass = "", ceil, which, axisMax = AXIS_MAX } = {}) {
  const rows = items.map((c) => {
    const w = Math.max(0, Math.min(c.weight, axisMax));
    let cls = fillClass;
    if (!fillClass && c.wk_return_pct != null) cls = c.wk_return_pct > 0 ? "up" : c.wk_return_pct < 0 ? "down" : "";
    const wk = c.wk_return_pct == null ? "" : ` <small>${c.wk_return_pct > 0 ? "+" : ""}${c.wk_return_pct.toFixed(1)}%</small>`;
    return `<div class="bar-row" title="${esc(c.name || c.code)} ${c.weight}%">
      <span class="lab">${esc(c.name || c.code)}</span>
      <span class="bar-track"><span class="bar-fill ${cls}" style="width:${w / axisMax * 100}%"></span></span>
      <span class="val">${c.weight.toFixed(2)}%${wk}</span></div>`;
  }).join("");
  const refs = ceil ? `<div class="refbox" style="left:104px;right:50px">${refBox(ceil, axisMax, which)}</div>` : "";
  return el(`<div>
    <div class="bars" style="position:relative">${rows}${refs}</div>
    <div class="axis" style="padding-left:104px"><span>0%</span><span>25</span><span>30</span><span>35%+</span></div>
  </div>`);
}

function renderCurrent(e) {
  const b = e.weights.etf_weight_krx;
  const wrap = el(`<div></div>`);
  wrap.appendChild(el(`<div class="colhd"><span class="t">현재 개별종목 비중 <small>① KRX 바스켓</small></span>
    <span class="q">기준 ${esc(b ? b.as_of : "—")}</span></div>`));
  if (!b || !b.constituents || !b.constituents.length) {
    wrap.appendChild(emptyState("데이터 미수신", "KRX 바스켓 구성종목 데이터가 없습니다"));
    return wrap;
  }
  const cons = [...b.constituents].sort((a, b) => b.weight - a.weight);
  wrap.appendChild(barList(cons, { ceil: e.methodology.ceilings, which: "current" }));
  if (b.cash)
    wrap.appendChild(el(`<div class="cash">현금·기타 <b>${b.cash.weight == null ? "—" : b.cash.weight.toFixed(2) + "%"}</b> · 합계검증 ${pct(b.sum_check)} · ${b.count}종목 · 지연 ${b.lag_business_days ?? "—"}영업일</div>`));
  return wrap;
}

function renderTarget(e) {
  const w3 = e.weights.index_target_weight || {};
  const cf = e.calendar.weight_fix || {};
  const eff = e.calendar.effective || {};
  const wrap = el(`<div></div>`);
  wrap.appendChild(el(`<div class="colhd"><span class="t">예상 목표비중 <small>③ ${esc(w3.basis || "유동시총 기준")}</small></span>
    <span class="q">품질 ${esc(QUALITY_KO[w3.quality] || w3.quality || "미수신")}</span></div>`));
  // 비중확정일 명시 (항상)
  wrap.appendChild(el(`<div class="confirm tgt">다음 <b>비중확정일 ${esc(cf.next_date || "미정")}</b>
    <span style="color:var(--muted2)">(기준: ${esc(cf.label || "—")})</span> · 적용 <b>${esc(eff.next_date || "미정")}</b></div>`));
  if (w3.quality && w3.quality !== "MISSING" && w3.constituents && w3.constituents.length) {
    const cons = [...w3.constituents].sort((a, b) => b.weight - a.weight)
      .map((c) => ({ code: c.code, name: c.name || c.code, weight: c.weight }));
    wrap.appendChild(barList(cons, { fillClass: "tgt", ceil: e.methodology.ceilings, which: "target" }));
    wrap.appendChild(el(`<div class="cash">기준일 ${esc(w3.as_of || "—")} · ${cons.length}종목 · ${esc(w3.note || "")}</div>`));
  } else {
    wrap.appendChild(emptyState("유동시총 미수신 → 산출 대기",
      "Bloomberg(시총 × 유통물량%)로 유동시총이 들어오면 지수 규칙(고정·실링)을 적용해 자동 산출됩니다. 위 비중확정일에 실제 값으로 확정."));
  }
  return wrap;
}

function emptyState(big, sub) {
  return el(`<div class="empty"><div class="big">${esc(big)}</div><div>${esc(sub)}</div></div>`);
}

function renderRight(e) {
  const c = e.calendar, t = e.trigger, s = e.scenario;
  const tl = el(`<div class="tl">
    <div class="step"><div class="k">종목 선정</div><div class="v">${esc(c.selection.label.replace("선정 ", ""))}</div><div class="d">${esc(c.selection.next_date || "—")}</div></div>
    <div class="arrow">→</div>
    <div class="step"><div class="k">비중 확정</div><div class="v" style="font-size:10px">${esc(c.weight_fix.label || "—")}</div><div class="d">${esc(c.weight_fix.next_date || "—")}</div></div>
    <div class="arrow">→</div>
    <div class="step"><div class="k">지수 적용</div><div class="v" style="font-size:10px">${esc(c.effective.label || "—")}</div><div class="d">${esc(c.effective.next_date || "—")}</div></div>
  </div>`);

  const maxIdx = e.weights.index_weight_current.max_weight;
  const gatesHtml = (t.gates || []).map((g) =>
    `<div class="g"><span>${esc(g.label)}</span><span class="s-${g.status}">${g.status === "UNKNOWN" ? "데이터 미확보" : g.status}${g.max_weight_pct != null ? " (" + g.max_weight_pct.toFixed(1) + "%)" : ""}</span></div>`).join("");
  const trig = el(`<div class="trig">
    <div class="status st-${t.final_status}">● 수시 트리거: ${esc(STATUS_KO[t.final_status] || t.final_status)}</div>
    <div class="kv"><span>현재 최대 지수비중 ②</span><b>${maxIdx == null ? "데이터 미수신" : pct(maxIdx)}</b></div>
    <div class="kv"><span>트리거 임계</span><b>${pct(t.threshold_pct, 0)}</b></div>
    <div class="kv"><span>관찰 조건</span><b>${t.gates ? "2중 게이트" : (t.required_days > 1 ? t.required_days + "영업일 연속" : "월말 종가")}</b></div>
    <div class="kv"><span>연속일 진행</span><b>${t.days_above == null ? "—" : t.days_above}/${t.required_days || "—"}</b></div>
    <div class="kv"><span>위원회 확인 필요</span><b>${t.committee_discretion ? "예" : "아니오"}</b></div>
    ${gatesHtml ? `<div class="kv" style="display:block"><div style="color:var(--muted2);margin-bottom:3px">게이트(전월말 AND 만기일)</div><div class="gates">${gatesHtml}</div></div>` : ""}
    <div class="reason">${esc(t.reason_ko)}</div>
  </div>`);

  const mb = s.max_basket_weight_krx;
  const gaugeFill = mb == null ? 0 : Math.min(mb / AXIS_MAX * 100, 100);
  const mark30 = 30 / AXIS_MAX * 100;
  const over = mb != null && mb >= 30;
  const scn = el(`<div class="scn">
    <span class="tag">${esc(s.label_ko)}</span>
    <div>① 최대 보유 <b>${s.max_basket_constituent ? esc(s.max_basket_constituent.name) : "—"}</b> <b>${pct(mb)}</b>
      ${over ? '<span style="color:var(--orange30)"> · 이미 30%↑(①, 공식 판정 아님)</span>' : ` · 30%까지 <b>${pct(s.distance_to_30_from_basket_pct)}</b>`}</div>
    <div class="gauge"><div class="fill" style="width:${gaugeFill}%"></div><div class="mark30" style="left:${mark30}%"></div></div>
  </div>`);

  const wrap = el(`<div></div>`);
  wrap.appendChild(tl); wrap.appendChild(trig); wrap.appendChild(scn);
  if (e.calendar.status !== "OK")
    wrap.appendChild(el(`<div style="margin-top:8px;font-size:10.5px;color:var(--watch)">⚠ 캘린더 ${esc(e.calendar.status)}: ${esc(e.calendar.note || "")}</div>`));
  return wrap;
}

function renderEvidence(e) {
  const p = e.provenance, d = e.dates, m = e.methodology;
  const rows = [
    ["KRX 기준일 / 조회시각", `<b>${esc(p.krx_as_of_date || "—")}</b> / ${esc(p.krx_retrieved_at || "—")}`],
    ["평가가격 기준일", esc(d.price_reference_date || "미확인(전일 종가 단정 안 함)")],
    ["다음 비중확정 / 적용", `<b>${esc(e.calendar.weight_fix.next_date || "—")}</b> / ${esc(e.calendar.effective.next_date || "—")}`],
    ["Bloomberg 입력", esc(p.bloomberg_input_date || "미입력")],
    ["방법론 버전 / 해시", `<b>${esc(e.methodology_version)}</b> · ${esc(p.methodology_pdf)} · ${esc(p.methodology_sha256)}`],
    ["가중 방식", esc(m.weighting_summary)],
    ["실링(정기/수시)", `${m.ceilings.regular == null ? "—" : m.ceilings.regular + "%"} (${esc(m.ceilings.regular_label)}) / ${m.ceilings.adhoc == null ? "—" : m.ceilings.adhoc + "%"}`],
    ["변형 / 종목수", `${esc(m.return_type || "—")} · ${m.count.target ?? (m.count.min + "~" + m.count.max)}종`],
    ["선정 재현성", m.reproducible_selection ? "재현 가능" : "재현 불가(키워드/매출) — 차기 선정은 후보 추리기까지"],
    ["계산식 버전 / 이전월 대체", `${esc(p.calc_version)} / ${p.prior_month_substitution ? "사용" : "미사용"}`],
  ];
  return el(`<table>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("")}</table>`);
}

main();

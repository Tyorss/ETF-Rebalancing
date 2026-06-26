"use strict";
const AXIS_MAX = 40;

const STATUS = {
  FIRED: { ko: "트리거 발생", cls: "s-fired" },
  COMMITTEE: { ko: "정량충족·위원회", cls: "s-committee" },
  EXCEEDED: { ko: "월중 30% 초과", cls: "s-exceeded" },
  NEAR: { ko: "근접(27%+)", cls: "s-near" },
  SAFE: { ko: "여유", cls: "s-safe" },
  REGULAR: { ko: "정기변경월", cls: "s-regular" },
};
const pct = (x, d = 2) => (x == null || Number.isNaN(x)) ? "—" : `${Number(x).toFixed(d)}%`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const el = (h) => { const t = document.createElement("template"); t.innerHTML = h.trim(); return t.content.firstElementChild; };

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
    `1~6월 월별 백테스트 · 생성 <b>${esc(data.generated_at)}</b> · 일별 ① 바스켓 기준(프록시)`;
  document.getElementById("ver").textContent = ` · schema ${data.schema_version}`;
  document.getElementById("disc-body").textContent = data.disclaimer_ko || "";

  // 상단: 상태 범례
  const strip = document.getElementById("strip");
  strip.className = "legend2";
  strip.innerHTML = Object.values(STATUS).map((s) => `<span class="lg ${s.cls}">${s.ko}</span>`).join("")
    + `<span class="lgnote">막대/선 = ① KRX 바스켓 최대종목 비중 · 공식 트리거는 지수비중②</span>`;

  const rows = document.getElementById("rows");
  data.etfs.forEach((e) => rows.appendChild(renderCard(e)));
}

function renderCard(e) {
  const fired = e.months.filter((m) => ["FIRED", "COMMITTEE"].includes(m.trigger.status)).length;
  const exceeded = e.months.filter((m) => m.trigger.status === "EXCEEDED").length;
  const card = el(`
    <div class="card">
      <div class="hd">
        <span class="title">${esc(e.etf_name)}</span>
        <span class="idx">${esc(e.etf_code)} · ${esc(e.index_id)} · ${esc(e.methodology_version)} · ${esc(e.return_type || "")}</span>
        <span class="spacer"></span>
        <span class="badge ${fired ? "bad" : exceeded ? "warn" : "ok"}">발생 ${fired}M · 월중초과 ${exceeded}M</span>
        <span class="badge">임계 30% · ${e.rule.committee_discretion ? "위원회 재량" : "규칙 자동"} · 수시실링 ${e.rule.adhoc_ceiling ?? "—"}%</span>
      </div>
      <div class="cbody">
        <div class="chart"></div>
        <div class="mstrip"></div>
        <div class="detail"></div>
      </div>
      <div class="rulebar">관찰조건: ${esc(e.rule.observation_label)}</div>
    </div>`);
  card.querySelector(".chart").appendChild(lineChart(e.daily_max_series));
  const strip = card.querySelector(".mstrip");
  const detail = card.querySelector(".detail");
  e.months.forEach((m, i) => {
    const mc = renderMonthCard(m);
    mc.onclick = () => { strip.querySelectorAll(".mcard").forEach((x) => x.classList.remove("sel")); mc.classList.add("sel"); showDetail(detail, e, m); };
    strip.appendChild(mc);
    if (i === e.months.length - 1) { mc.classList.add("sel"); showDetail(detail, e, m); }
  });
  return card;
}

function renderMonthCard(m) {
  const t = m.trigger, s = STATUS[t.status] || { ko: t.status, cls: "" };
  const dist = t.distance_pct;
  const distTxt = dist == null ? "—" : (dist >= 0 ? `${dist.toFixed(1)}%p 남음` : `${(-dist).toFixed(1)}%p 초과`);
  return el(`
    <div class="mcard ${s.cls}" data-m="${m.m}">
      <div class="mh"><b>${esc(m.label)}</b><span class="mbadge">${esc(s.ko)}</span></div>
      <div class="mrow">최고 <b>${pct(m.peak)}</b> <span class="mn">${esc(m.peak_name || "")}</span></div>
      <div class="mrow">30%까지 <b>${distTxt}</b></div>
      <div class="mrow">초과 <b>${t.days_over_30}일</b> · ${esc(t.margin_period)}</div>
      ${t.note ? `<div class="mnote">${esc(t.note)}</div>` : ""}
    </div>`);
}

function showDetail(host, e, m) {
  host.innerHTML = "";
  const cons = [...m.composition].sort((a, b) => b.weight - a.weight).slice(0, 24);
  const ceilReg = e.rule.adhoc_ceiling; // 시각 참고선(수시 실링)
  const refs = `<div class="refbox" style="left:104px;right:48px">
      <div class="ref r25" style="left:${25 / AXIS_MAX * 100}%"></div>
      <div class="ref r30" style="left:${30 / AXIS_MAX * 100}%"></div>
    </div>`;
  const bars = cons.map((c) => {
    const w = Math.max(0, Math.min(c.weight, AXIS_MAX));
    const cls = c.weight > 30 ? "hot" : c.weight >= 27 ? "warm" : "";
    return `<div class="bar-row"><span class="lab">${esc(c.name)}</span>
      <span class="bar-track"><span class="bar-fill ${cls}" style="width:${w / AXIS_MAX * 100}%"></span></span>
      <span class="val">${c.weight.toFixed(2)}%</span></div>`;
  }).join("");
  host.appendChild(el(`<div>
    <div class="dh">${esc(m.label)} 구성종목 비중 <small>① KRX 바스켓 · 기준 ${esc(m.as_of)} · ${cons.length}종목</small></div>
    <div class="bars" style="position:relative">${bars}${refs}</div>
    <div class="axis" style="padding-left:104px"><span>0%</span><span>25</span><span>30</span><span>${AXIS_MAX}%+</span></div>
  </div>`));
}

function lineChart(series) {
  const w = 1100, h = 150, pad = { l: 30, r: 8, t: 8, b: 16 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  const peak = series.reduce((a, p) => Math.max(a, p.weight), 0);
  const ymax = Math.max(35, Math.ceil((peak + 3) / 5) * 5);
  const n = series.length;
  const X = (i) => pad.l + (n <= 1 ? 0 : i / (n - 1) * iw);
  const Y = (v) => pad.t + (1 - Math.min(v, ymax) / ymax) * ih;
  let d = "";
  series.forEach((p, i) => { d += (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p.weight).toFixed(1) + " "; });
  const refLine = (v, cls, lab) =>
    `<line x1="${pad.l}" x2="${w - pad.r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="${cls}"/>` +
    `<text x="${pad.l - 3}" y="${(Y(v) + 3).toFixed(1)}" class="yl">${lab}</text>`;
  // 월 경계 라벨
  let mticks = "";
  let prevM = "";
  series.forEach((p, i) => {
    const mo = p.date.slice(5, 7);
    if (mo !== prevM) {
      mticks += `<line x1="${X(i).toFixed(1)}" x2="${X(i).toFixed(1)}" y1="${pad.t}" y2="${h - pad.b}" class="mt"/>` +
        `<text x="${(X(i) + 2).toFixed(1)}" y="${h - 4}" class="xl">${parseInt(mo, 10)}월</text>`;
      prevM = mo;
    }
  });
  const dots = series.map((p, i) => p.weight > 30
    ? `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.weight).toFixed(1)}" r="1.7" class="hotdot"/>` : "").join("");
  return el(`<svg viewBox="0 0 ${w} ${h}" class="lc" preserveAspectRatio="none">
    ${mticks}${refLine(30, "r30", "30")}${refLine(25, "r25", "25")}
    <path d="${d}" class="ln"/>${dots}
  </svg>`);
}

main();

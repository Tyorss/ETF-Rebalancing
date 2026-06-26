#!/usr/bin/env node
/*
 * 월별 백테스트 데이터 생성기.
 * 입력: config + methodology_rules + data/seed/history/{code}.csv(일별 ① 비중, 1/2~6/17)
 *        + data/seed/krx_basket_20260624.csv(6/24 스냅샷)로 6월 연장.
 * 출력: web/data/backtest.json
 *
 * 트리거 백테스트는 ① 바스켓 최대종목 비중을 '프록시'로 룰을 적용한다(공식 ②비중 아님).
 * 30% 임계까지의 (1) 비중 여유 %p, (2) 연속일/게이트 진행을 함께 산출.
 *
 * 사용: node tools/generate_backtest.js
 */
const fs = require("fs");
const path = require("path");
const REPO = path.resolve(__dirname, "..");
const OUT = path.join(REPO, "web", "data", "backtest.json");
const T = 30; // 트리거 임계 %

const DISCLAIMER =
  "월별 백테스트는 한국거래소 KRX/ETF PDF의 일별 ① 바스켓 비중을 사용합니다. 수시 트리거 판정은 원칙적으로 " +
  "지수비중②이 기준이나, 과거 ②가 없으므로 여기서는 ① 최대종목 비중을 '프록시'로 룰을 적용합니다(공식 판정 아님). " +
  "현금·추적오차로 ①과 ②는 다를 수 있습니다. 정기변경월·위원회 재량·구지수 전환(KODEX 2026-05-13)은 주석으로 표시합니다.";

const MONTH_LABEL = { 1: "1월", 2: "2월", 3: "3월", 4: "4월", 5: "5월", 6: "6월" };

function parsePivot(file) {
  const txt = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  const lines = txt.split(/\r?\n/).filter((l) => l.trim());
  const header = lines[0].split(",");
  const days = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    const date = (c[0] || "").trim();
    if (!/^\d{8}$/.test(date)) continue;
    const w = {};
    for (let j = 2; j < header.length; j++) {
      const nm = header[j];
      if (!nm || /현금|기타/.test(nm)) continue;
      const v = parseFloat(c[j]);
      if (Number.isFinite(v)) w[nm] = v;
    }
    days.push({ date, weights: w });
  }
  return days;
}

function parseSnapshot() {
  // 6/24 long CSV → { etfCode: {date, weights:{name:weight}} }
  const txt = fs.readFileSync(path.join(REPO, "data", "seed", "krx_basket_20260624.csv"), "utf8").replace(/^﻿/, "");
  const lines = txt.split(/\r?\n/).filter((l) => l.trim());
  const h = lines[0].split(",");
  const ix = (n) => h.indexOf(n);
  const out = {};
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    const etf = c[ix("ETF코드")], kind = c[ix("구분")];
    if (kind === "현금성") continue;
    const nm = c[ix("종목명")], w = parseFloat(c[ix("비중")]);
    if (!Number.isFinite(w)) continue;
    (out[etf] = out[etf] || { date: "20260624", weights: {} }).weights[nm] = w;
  }
  return out;
}

const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const r2 = (x) => Math.round(x * 100) / 100;
function maxOf(weights) {
  let n = null, m = -Infinity;
  for (const k in weights) if (weights[k] > m) { m = weights[k]; n = k; }
  return { name: n, weight: m === -Infinity ? null : m };
}

function evalMonth(rule, monthSeries, prevMonthEndMax) {
  // monthSeries: [{date, weight, name}] 정렬됨(해당 월). ① 바스켓 최대종목 비중 프록시.
  const t = rule.adhoc_trigger, obs = t.observation || {};
  const month = parseInt(monthSeries[0].date.slice(5, 7), 10);
  const excluded = (t.excluded_months || []).includes(month);
  const peakDay = monthSeries.reduce((a, b) => (b.weight > a.weight ? b : a));
  const peak = peakDay.weight;
  const daysOver = monthSeries.filter((d) => d.weight > T).length;
  let longest = 0, cur = 0;
  for (const d of monthSeries) { if (d.weight > T) { cur++; longest = Math.max(longest, cur); } else cur = 0; }
  const monthEnd = monthSeries[monthSeries.length - 1];

  const base = { peak: r2(peak), peak_name: peakDay.name, peak_date: peakDay.date,
                 days_over_30: daysOver, longest_run: longest, distance_pct: r2(T - peak) };

  if (excluded)
    return { ...base, status: "REGULAR", official_fired: false, margin_period: "정기변경월 — 수시 제외", eval_note: "정기변경월" };

  let official = false, period = "", evalNote = "";
  if (obs.consecutive) {
    const req = obs.window_business_days;
    if (t.scope === "daily") {                    // KSS: 아무 때나 3영업일 연속
      official = longest >= req; period = `최장 연속 ${longest}/${req}일`;
    } else {                                       // MSE/HBM: 월말 마지막 req 영업일 윈도
      const win = monthSeries.slice(-req);
      const oc = win.filter((d) => d.weight > T).length;
      official = oc >= req; period = `월말 ${oc}/${req}일 연속 · 월중 최장 ${longest}일`;
    }
    evalNote = `${req}영업일 연속 30%`;
  } else if (t.gate_logic === "AND") {             // NHS 2중 게이트
    const g1 = prevMonthEndMax != null && prevMonthEndMax > T, g2 = monthEnd.weight > T;
    official = g1 && g2;
    period = `전월말 ${g1 ? "초과" : "이하"} · 당월말 ${g2 ? "초과" : "이하"}`;
    evalNote = "2중 게이트(전월말 AND 만기일)";
  } else {                                          // NMS/SSC 월말 종가
    official = monthEnd.weight > T; period = `월말 ${r2(monthEnd.weight)}%`; evalNote = "월말 종가 30%";
  }

  let status;
  if (official) status = t.committee_discretion ? "COMMITTEE" : "FIRED";
  else if (peak > T) status = "EXCEEDED";          // 월중 30% 초과했으나 공식 윈도 미충족(드리프트/리셋)
  else if (peak >= T - 3) status = "NEAR";
  else status = "SAFE";
  return { ...base, status, official_fired: official, margin_period: period, eval_note: evalNote };
}

function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(REPO, "config", "etfs.json"), "utf8"));
  const snap = parseSnapshot();
  const etfs = cfg.etfs.map((e) => {
    const rule = JSON.parse(fs.readFileSync(path.join(REPO, e.rules_file), "utf8"));
    let days = parsePivot(path.join(REPO, "data", "seed", "history", e.etf_code + ".csv"));
    // 6/24 스냅샷으로 6월 연장(중복일 제외)
    const s = snap[e.etf_code];
    if (s && !days.find((d) => d.date === s.date)) days.push(s);
    days.sort((a, b) => a.date.localeCompare(b.date));

    const daily = days.map((d) => { const m = maxOf(d.weights); return { date: iso(d.date), weight: r2(m.weight), name: m.name }; });

    // 월별 그룹
    const byMonth = {};
    days.forEach((d, i) => { const m = parseInt(d.date.slice(4, 6), 10); (byMonth[m] = byMonth[m] || []).push({ ...d, _i: i }); });

    const monthEndMax = {};
    Object.keys(byMonth).forEach((m) => { const arr = byMonth[m]; monthEndMax[m] = maxOf(arr[arr.length - 1].weights).weight; });

    const months = Object.keys(byMonth).map(Number).sort((a, b) => a - b).map((m) => {
      const arr = byMonth[m];
      const series = arr.map((d) => { const x = maxOf(d.weights); return { date: iso(d.date), weight: r2(x.weight), name: x.name }; });
      const last = arr[arr.length - 1];
      const composition = Object.entries(last.weights).map(([name, weight]) => ({ name, weight: r2(weight) }))
        .sort((a, b) => b.weight - a.weight);
      const trig = evalMonth(rule, series, monthEndMax[m - 1] != null ? monthEndMax[m - 1] : null);
      let note = "";
      if (e.index_id === "FI00.WLT.NMS" && m <= 5) note = "2026-05-13 이전 구지수(FnGuide AI반도체) 구간 — 현행 TOP2+ 룰 근사";
      return { m, label: MONTH_LABEL[m], as_of: iso(last.date), composition,
               peak: trig.peak, peak_name: trig.peak_name, trigger: { ...trig, note } };
    });

    return {
      etf_code: e.etf_code, etf_name: e.etf_name, issuer: e.issuer,
      index_id: e.index_id, index_name_ko: e.index_name_ko,
      methodology_version: e.methodology_version, return_type: rule.return_type,
      rule: {
        threshold_pct: T,
        observation_label: rule.adhoc_trigger.notes || "",
        committee_discretion: !!rule.adhoc_trigger.committee_discretion,
        excluded_months: rule.adhoc_trigger.excluded_months || [],
        adhoc_ceiling: rule.ceilings.adhoc != null ? r2(rule.ceilings.adhoc * 100) : null,
      },
      daily_max_series: daily,
      months,
    };
  });

  const out = { schema_version: "bt-1.0", generated_at: "2026-06-26T09:00:00+09:00",
                generator: "backtest-seed", disclaimer_ko: DISCLAIMER, months: [1, 2, 3, 4, 5, 6], etfs };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2), "utf8");
  console.log(`backtest.json 생성: ${OUT} (ETF ${etfs.length}종)`);
  for (const e of etfs)
    console.log(`  ${e.etf_code} ${e.etf_name}: ` + e.months.map((m) => `${m.label}:${m.trigger.status}(${m.peak}%,${m.trigger.days_over_30}d)`).join(" "));
}
main();

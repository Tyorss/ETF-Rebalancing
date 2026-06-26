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
const YEAR = 2026;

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
    const aum = parseFloat(c[1]);
    const w = {};
    for (let j = 2; j < header.length; j++) {
      const nm = header[j];
      if (!nm || /현금|기타/.test(nm)) continue;
      const v = parseFloat(c[j]);
      if (Number.isFinite(v)) w[nm] = v;
    }
    days.push({ date, aum: Number.isFinite(aum) ? aum : null, weights: w, details: {} });
  }
  return days;
}

function parseSnapshot() {
  // 6/24 long CSV → { etfCode: {date, weights:{name:weight}} }
  const txt = fs.readFileSync(path.join(REPO, "data", "seed", "krx_basket_20260624.csv"), "utf8").replace(/^﻿/, "");
  const lines = txt.split(/\r?\n/).filter((l) => l.trim());
  const h = lines[0].split(",");
  const ix = (n) => h.indexOf(n);
  const firstIx = (names) => names.map(ix).find((i) => i >= 0);
  const adv20Ix = firstIx(["20일평균거래대금", "20일 평균 거래대금", "20D_AVG_TRADING_VALUE", "avg_trading_value_20d"]);
  const out = {};
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    const etf = c[ix("ETF코드")], kind = c[ix("구분")];
    if (kind === "현금성") continue;
    const nm = c[ix("종목명")], w = parseFloat(c[ix("비중")]);
    if (!Number.isFinite(w)) continue;
    const row = (out[etf] = out[etf] || { date: "20260624", aum: null, weights: {}, details: {} });
    row.weights[nm] = w;
    row.details[nm] = {
      code: c[ix("종목코드")] || null,
      quantity: parseFloat(c[ix("수량")]) || null,
      value: parseFloat(c[ix("평가금액")]) || null,
      price: parseFloat(c[ix("종가")]) || null,
      avg_trading_value_20d: adv20Ix >= 0 ? (parseFloat(c[adv20Ix]) || null) : null,
    };
  }
  return out;
}

const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const r2 = (x) => Math.round(x * 100) / 100;
const compact = (d) => d.replaceAll("-", "");
function maxOf(weights) {
  let n = null, m = -Infinity;
  for (const k in weights) if (weights[k] > m) { m = weights[k]; n = k; }
  return { name: n, weight: m === -Infinity ? null : m };
}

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
function prevBday(ymd) {
  return addBdays(ymd, -1);
}
function monthEndBday(year, month) {
  const d = new Date(Date.UTC(year, month, 0));
  while (!isBday(d)) d.setUTCDate(d.getUTCDate() - 1);
  return dateIso(d);
}
function firstBdayNextWeek(ymd) {
  const d = dateObj(ymd);
  const wd = d.getUTCDay();
  const daysToMonday = ((8 - wd) % 7) || 7;
  d.setUTCDate(d.getUTCDate() + daysToMonday);
  while (!isBday(d)) d.setUTCDate(d.getUTCDate() + 1);
  return dateIso(d);
}
function weightRefFromSpec(spec, expiryDate, applyDate) {
  if (spec === "D_close") return expiryDate;
  if (spec === "D_minus_1_close") return prevBday(expiryDate);
  if (spec === "D_plus_2_close") return addBdays(expiryDate, 2);
  if (spec === "rebalance_minus_2_bday_close") return addBdays(applyDate, -2);
  return null;
}
function labelForWeightRef(spec) {
  return {
    D_close: "만기일 D 종가",
    D_minus_1_close: "만기 직전일 D-1 종가",
    D_plus_2_close: "만기 D+2 종가",
    rebalance_minus_2_bday_close: "개편일 D-2 종가",
    month_end_close: "월말 종가",
    month_end_T_close: "월말 T 종가",
    month_end_D_close: "월말 D 종가",
    option_expiry_D_close: "옵션/선물 만기일 D 종가",
    T_close: "트리거 확정일 T 종가",
  }[spec] || "방법론 기준일";
}
function applyDateForRegular(rule, month) {
  const sch = rule.schedule.regular_rebalance;
  const D = EXPIRY_2026[month].option;
  const offset = sch.offset_business_days;
  if (sch.anchor === "option_expiry_next_week_first_bday") return firstBdayNextWeek(D);
  if (Array.isArray(offset)) return offset.map((n) => addBdays(D, n)).join("~");
  if (Number.isFinite(offset)) return addBdays(D, offset);
  return D;
}
function regularPlan(rule, month) {
  const sch = rule.schedule.regular_rebalance;
  const expiry = EXPIRY_2026[month];
  const applyDate = applyDateForRegular(rule, month);
  const firstApply = applyDate.split("~")[0];
  const weightFixDate = weightRefFromSpec(sch.weight_ref_date, expiry.option, firstApply);
  return {
    event_kind: "regular",
    basis_label: labelForWeightRef(sch.weight_ref_date),
    expiry_option: expiry.option,
    expiry_future: expiry.future,
    expiry_note: expiry.note,
    weight_fix_date: weightFixDate,
    apply_date: applyDate,
  };
}
function adhocPlan(rule, month, trig) {
  const t = rule.adhoc_trigger || {};
  const spec = t.weight_ref_date;
  let weightFixDate;
  if (spec === "option_expiry_D_close") weightFixDate = EXPIRY_2026[month].option;
  else if (spec === "T_close") weightFixDate = trig.trigger_ref_date || trig.peak_date;
  else weightFixDate = monthEndBday(YEAR, month);
  const applyOffset = Number.isFinite(t.apply_offset_business_days) ? t.apply_offset_business_days : 0;
  const applyDate = weightFixDate ? addBdays(weightFixDate, applyOffset) : null;
  return {
    event_kind: "adhoc",
    basis_label: labelForWeightRef(spec),
    expiry_option: EXPIRY_2026[month].option,
    expiry_future: EXPIRY_2026[month].future,
    expiry_note: EXPIRY_2026[month].note,
    weight_fix_date: weightFixDate,
    apply_date: applyDate,
  };
}
function observationPlan(rule, month, trig) {
  const t = rule.adhoc_trigger || {};
  let weightFixDate;
  if (t.weight_ref_date === "option_expiry_D_close" || t.gate_logic === "AND") weightFixDate = EXPIRY_2026[month].option;
  else if (t.weight_ref_date === "T_close") weightFixDate = trig.peak_date;
  else weightFixDate = monthEndBday(YEAR, month);
  return {
    event_kind: "none",
    basis_label: t.gate_logic === "AND" ? "트리거 관찰: 전월말 + 만기일 D" : "트리거 관찰 기준일",
    expiry_option: EXPIRY_2026[month].option,
    expiry_future: EXPIRY_2026[month].future,
    expiry_note: EXPIRY_2026[month].note,
    weight_fix_date: weightFixDate,
    apply_date: null,
  };
}
function planForMonth(rule, month, trig) {
  const regularMonths = rule.schedule?.regular_rebalance?.months || [];
  if (regularMonths.includes(month)) return regularPlan(rule, month);
  if (trig.official_fired) return adhocPlan(rule, month, trig);
  return observationPlan(rule, month, trig);
}
function pickOnOrBefore(arr, ymd) {
  const key = compact(ymd);
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].date <= key) return arr[i];
  }
  return arr[0];
}
function aumOnOrBefore(days, ymd) {
  const rec = aumRecordOnOrBefore(days, ymd);
  return rec ? rec.value : null;
}
function aumRecordOnOrBefore(days, ymd) {
  const key = compact(ymd);
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].date <= key && Number.isFinite(days[i].aum)) {
      return { date: iso(days[i].date), value: days[i].aum };
    }
  }
  return null;
}

function evalMonth(rule, monthSeries, prevMonthEndMax, expiryDay) {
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
  const expiryBasis = expiryDay || monthEnd;

  const base = { peak: r2(peak), peak_name: peakDay.name, peak_date: peakDay.date,
                 days_over_30: daysOver, longest_run: longest, distance_pct: r2(T - peak) };

  if (excluded)
    return { ...base, status: "REGULAR", official_fired: false, margin_period: "정기변경월 — 수시 제외", eval_note: "정기변경월" };

  let official = false, period = "", evalNote = "";
  let triggerRefDate = null;
  if (obs.consecutive) {
    const req = obs.window_business_days;
    if (t.scope === "daily") {                    // KSS: 아무 때나 3영업일 연속
      official = longest >= req; period = `최장 연속 ${longest}/${req}일`;
      let curRun = 0;
      for (const d of monthSeries) {
        curRun = d.weight > T ? curRun + 1 : 0;
        if (curRun >= req) { triggerRefDate = d.date; break; }
      }
    } else {                                       // MSE/HBM: 월말 마지막 req 영업일 윈도
      const win = monthSeries.slice(-req);
      const oc = win.filter((d) => d.weight > T).length;
      official = oc >= req; period = `월말 ${oc}/${req}일 연속 · 월중 최장 ${longest}일`;
      triggerRefDate = monthEnd.date;
    }
    evalNote = `${req}영업일 연속 30%`;
  } else if (t.gate_logic === "AND") {             // NHS 2중 게이트
    const g1 = prevMonthEndMax != null && prevMonthEndMax > T, g2 = expiryBasis.weight > T;
    official = g1 && g2;
    period = `전월말 ${g1 ? "초과" : "이하"} · 만기일 ${g2 ? "초과" : "이하"}`;
    evalNote = "2중 게이트(전월말 AND 만기일)";
    triggerRefDate = expiryBasis.date;
  } else {                                          // NMS/SSC 월말 종가
    official = monthEnd.weight > T; period = `월말 ${r2(monthEnd.weight)}%`; evalNote = "월말 종가 30%";
    triggerRefDate = monthEnd.date;
  }

  let status;
  if (official) status = t.committee_discretion ? "COMMITTEE" : "FIRED";
  else if (peak > T) status = "EXCEEDED";          // 월중 30% 초과했으나 공식 윈도 미충족(드리프트/리셋)
  else if (peak >= T - 3) status = "NEAR";
  else status = "SAFE";
  return { ...base, status, official_fired: official, margin_period: period, eval_note: evalNote, trigger_ref_date: triggerRefDate };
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
    const currentAsOf = iso(days[days.length - 1].date);
    const currentAumRecord = aumRecordOnOrBefore(days, currentAsOf);

    const daily = days.map((d) => { const m = maxOf(d.weights); return { date: iso(d.date), weight: r2(m.weight), name: m.name }; });

    // 월별 그룹
    const byMonth = {};
    days.forEach((d, i) => { const m = parseInt(d.date.slice(4, 6), 10); (byMonth[m] = byMonth[m] || []).push({ ...d, _i: i }); });

    const monthEndMax = {};
    Object.keys(byMonth).forEach((m) => { const arr = byMonth[m]; monthEndMax[m] = maxOf(arr[arr.length - 1].weights).weight; });

    const months = Object.keys(byMonth).map(Number).sort((a, b) => a - b).map((m) => {
      const arr = byMonth[m];
      const series = arr.map((d) => { const x = maxOf(d.weights); return { date: iso(d.date), weight: r2(x.weight), name: x.name }; });
      const expiryDay = pickOnOrBefore(arr, EXPIRY_2026[m].option);
      const expiryMax = (() => { const x = maxOf(expiryDay.weights); return { date: iso(expiryDay.date), weight: r2(x.weight), name: x.name }; })();
      const trig = evalMonth(rule, series, monthEndMax[m - 1] != null ? monthEndMax[m - 1] : null, expiryMax);
      const basis = planForMonth(rule, m, trig);
      const baseDay = pickOnOrBefore(arr, basis.weight_fix_date || iso(arr[arr.length - 1].date));
      const aumRecord = Number.isFinite(baseDay.aum)
        ? { date: iso(baseDay.date), value: baseDay.aum }
        : aumRecordOnOrBefore(days, iso(baseDay.date));
      const aum = aumRecord ? aumRecord.value : null;
      const composition = Object.entries(baseDay.weights).map(([name, weight]) => {
        const detail = baseDay.details?.[name] || {};
        return {
          name,
          weight: r2(weight),
          code: detail.code || null,
          price: Number.isFinite(detail.price) ? detail.price : null,
          source_quantity: Number.isFinite(detail.quantity) ? detail.quantity : null,
          source_value: Number.isFinite(detail.value) ? detail.value : null,
          avg_trading_value_20d: Number.isFinite(detail.avg_trading_value_20d) ? detail.avg_trading_value_20d : null,
        };
      })
        .sort((a, b) => b.weight - a.weight);
      let note = "";
      if (e.index_id === "FI00.WLT.NMS" && m <= 5) note = "2026-05-13 이전 구지수(FnGuide AI반도체) 구간 — 현행 TOP2+ 룰 근사";
      return { m, label: MONTH_LABEL[m], as_of: iso(baseDay.date), basis, aum, aum_as_of: aumRecord?.date || null, composition,
               peak: trig.peak, peak_name: trig.peak_name, trigger: { ...trig, note } };
    });

    return {
      etf_code: e.etf_code, etf_name: e.etf_name, issuer: e.issuer,
      index_id: e.index_id, index_name_ko: e.index_name_ko,
      current_as_of: currentAsOf, current_aum: currentAumRecord?.value || null, current_aum_as_of: currentAumRecord?.date || null,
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

  const out = { schema_version: "bt-1.1", generated_at: "2026-06-26T09:00:00+09:00",
                generator: "backtest-seed", disclaimer_ko: DISCLAIMER, months: [1, 2, 3, 4, 5, 6],
                expiry_calendar_2026: EXPIRY_2026, etfs };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2), "utf8");
  console.log(`backtest.json 생성: ${OUT} (ETF ${etfs.length}종)`);
  for (const e of etfs)
    console.log(`  ${e.etf_code} ${e.etf_name}: ` + e.months.map((m) => `${m.label}:${m.trigger.status}(${m.peak}%,${m.trigger.days_over_30}d)`).join(" "));
}
main();

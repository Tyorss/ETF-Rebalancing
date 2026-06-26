#!/usr/bin/env node
/*
 * 시드 dashboard.json 생성기 (실데이터).
 * 입력: config/etfs.json + methodology_rules/*.json + data/seed/krx_basket_20260624.csv (실 KRX/funetf 바스켓).
 * 출력: web/data/dashboard.json  (docs/DATA_CONTRACT.md 준수)
 *
 * 원칙: ①(KRX 바스켓)은 실데이터, ②/③(지수비중)은 MISSING, 트리거는 UNDETERMINED.
 * 목데이터 절대 금지 — 없는 값은 null.
 *
 * 사용: node tools/generate_seed.js [--today YYYY-MM-DD]
 * (Python ETL etl/export_dashboard.py 와 동일 스키마. Python 미설치 환경의 시드용.)
 */
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const CSV = path.join(REPO, "data", "seed", "krx_basket_20260624.csv");
const OUT = path.join(REPO, "web", "data", "dashboard.json");

const argToday = (() => {
  const i = process.argv.indexOf("--today");
  return i >= 0 ? process.argv[i + 1] : "2026-06-26";
})();

const DISCLAIMER =
  "ETF 구성비중은 한국거래소 KRX PDF(납입자산구성내역) 기준입니다. 화면 조회시각과 구성내역 기준일·" +
  "평가가격 기준일은 다를 수 있으며, 운용사 홈페이지 보유현황과 현금·미수금·파생 처리·분모·업데이트 시점 " +
  "차이로 상이할 수 있습니다. 실제 매매·리밸런싱 판단 전 운용사·지수산출기관 공식 공시를 확인하십시오. " +
  "수시 트리거(30%)는 지수비중 기준이며 ETF 바스켓 비중으로 판정하지 않습니다.";

// ── trading calendar (mirror of etl/trading_calendar.py) ──
const HOLIDAYS = new Set(["01-01", "03-01", "05-05", "06-06", "08-15", "10-03", "10-09", "12-25"]);
const md = (d) => `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const isTrading = (d) => d.getDay() !== 0 && d.getDay() !== 6 && !HOLIDAYS.has(md(d));
function prevTrading(d) { let c = new Date(d); do { c.setDate(c.getDate() - 1); } while (!isTrading(c)); return c; }
function nextTrading(d) { let c = new Date(d); do { c.setDate(c.getDate() + 1); } while (!isTrading(c)); return c; }
function addTradingDays(d, n) {
  let c = new Date(d);
  if (n === 0) return isTrading(c) ? c : prevTrading(c);
  const step = n > 0 ? nextTrading : prevTrading;
  for (let i = 0; i < Math.abs(n); i++) c = step(c);
  return c;
}
function monthEndTrading(y, m) { let d = new Date(y, m, 0); while (!isTrading(d)) d.setDate(d.getDate() - 1); return d; }
function optionExpiry(y, m) {
  let d = new Date(y, m - 1, 1), th = 0;
  while (true) { if (d.getDay() === 4) { th++; if (th === 2) break; } d.setDate(d.getDate() + 1); }
  while (!isTrading(d)) d = prevTrading(d);
  return d;
}
function bdaysBetween(a, b) { let n = 0, c = new Date(a); while (c < b) { c = nextTrading(c); n++; } return n; }

function nextSelection(rule, after) {
  const months = rule.schedule.selection.months;
  for (const y of [after.getFullYear(), after.getFullYear() + 1])
    for (const m of [...months].sort((x, z) => x - z)) {
      const me = monthEndTrading(y, m);
      if (me > after) return iso(me);
    }
  return null;
}
function nextRebalance(rule, after) {
  const s = rule.schedule.regular_rebalance, months = s.months, off = s.offset_business_days;
  for (const y of [after.getFullYear(), after.getFullYear() + 1])
    for (const m of [...months].sort((x, z) => x - z)) {
      const D = optionExpiry(y, m);
      let apply;
      if (Array.isArray(off)) apply = addTradingDays(D, off[0]);
      else if (s.anchor === "option_expiry_next_week_first_bday") {
        let mon = new Date(D); const add = ((7 - mon.getDay()) % 7) || 7; mon.setDate(mon.getDate() + add);
        while (!isTrading(mon)) mon = nextTrading(mon); apply = mon;
      } else if (off != null) apply = addTradingDays(D, off);
      else apply = D;
      if (apply <= after) continue;
      let wref = null, spec = s.weight_ref_date;
      if (spec === "D_close") wref = D;
      else if (spec === "D_minus_1_close") wref = prevTrading(D);
      else if (spec === "D_plus_2_close") wref = addTradingDays(D, 2);
      else if (spec === "rebalance_minus_2_bday_close") wref = addTradingDays(apply, -2);
      return { expiry_D: iso(D), apply_date: iso(apply), weight_fix_date: wref ? iso(wref) : null };
    }
  return null;
}

// ── helpers ──
const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);
const pct = (x) => (typeof x === "number" ? Math.round(x * 1e4) / 100 : null);
function priceMultipleTo30(wPct) {
  if (wPct == null || wPct <= 0 || wPct >= 100) return null;
  const w = wPct / 100, T = 0.30;
  return r4((T * (1 - w)) / (w * (1 - T)));
}

const WREF_KO = {
  D_close: "만기일 D 종가", D_minus_1_close: "만기 직전일 D-1 종가",
  D_plus_2_close: "D+2 종가", rebalance_minus_2_bday_close: "개편일 D-2 종가",
};
function effectiveLabel(s) {
  const off = s.offset_business_days;
  if (s.anchor === "option_expiry_next_week_first_bday") return "만기 익주 첫 영업일";
  if (Array.isArray(off)) return "만기 D+" + off.join("·");
  if (off != null) return "만기 D+" + off;
  return "만기일";
}

function parseCsv(file) {
  const txt = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  const lines = txt.split(/\r?\n/).filter((l) => l.trim().length);
  const header = lines[0].split(",");
  const idx = (name) => header.indexOf(name);
  const col = {
    date: idx("기준일"), etf: idx("ETF코드"), rank: idx("순위"), code: idx("종목코드"),
    name: idx("종목명"), kind: idx("구분"), w: idx("비중"), qty: idx("수량"),
    amt: idx("평가금액"), wk: idx("일주수익률"),
  };
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    rows.push({
      date: c[col.date], etf: c[col.etf], rank: parseInt(c[col.rank], 10),
      code: c[col.code], name: c[col.name], kind: c[col.kind],
      weight: parseFloat(c[col.w]), qty: parseFloat(c[col.amt] === "" ? "NaN" : c[col.qty]),
      amt: parseFloat(c[col.amt]), wk: parseFloat(c[col.wk]),
    });
  }
  return rows;
}

function ceilingLines(rule) {
  const c = rule.ceilings || {};
  const each = (rule.weighting || {}).top_n_weight_each;
  const regular = c.regular != null ? pct(c.regular) : (each != null ? pct(each) : null);
  const regularLabel = c.regular != null
    ? (c.regular_scope === "non_top2" ? "비TOP2 실링" : "정기 실링")
    : "상위N 고정비중";
  const adhoc = c.adhoc != null ? pct(c.adhoc) : regular;
  return { reference_25: 25, trigger_30: 30, regular, regular_label: regularLabel, adhoc,
           top2_fixed: c.top2_fixed != null ? pct(c.top2_fixed) : (each != null && /top2|topN/.test(rule.weighting.method) ? pct(each) : null) };
}

function main() {
  const cfg = JSON.parse(fs.readFileSync(path.join(REPO, "config", "etfs.json"), "utf8"));
  const rows = parseCsv(CSV);
  const today = new Date(argToday + "T00:00:00");
  const thr = cfg.freshness_thresholds_days;
  const nowISO = argToday + "T09:00:00+09:00"; // 시드 기준 생성시각(결정적)

  const etfs = cfg.etfs.map((e) => {
    const rule = JSON.parse(fs.readFileSync(path.join(REPO, e.rules_file), "utf8"));
    const mine = rows.filter((r) => r.etf === e.etf_code);
    const asOf = mine.length ? mine[0].date : null;
    const cons = mine.filter((r) => r.kind !== "현금성").map((r) => ({
      code: r.code, name: r.name, asset_type: r.kind, weight: r4(r.weight), rank: r.rank,
      wk_return_pct: Number.isFinite(r.wk) ? r4(r.wk) : null,
    }));
    const cashRow = mine.find((r) => r.kind === "현금성");
    const cash = cashRow ? { weight: r4(cashRow.weight), amount: cashRow.amt } : null;
    const sum = mine.reduce((a, r) => a + (Number.isFinite(r.weight) ? r.weight : 0), 0);
    const lag = asOf ? bdaysBetween(new Date(asOf + "T00:00:00"), today) : null;
    const fresh = asOf ? (lag > thr.krx_basket ? "STALE" : "FRESH") : "MISSING";

    const basket = asOf ? {
      as_of: asOf, source: "funetf/KRX", constituents: cons, cash,
      sum_check: r4(sum), count: cons.length, freshness: fresh, lag_business_days: lag,
    } : null;

    const missingW = { as_of: null, quality: "MISSING", constituents: null,
                       max_constituent: null, max_weight: null, freshness: "MISSING" };

    const t = rule.adhoc_trigger;
    const obs = t.observation || {};
    const gates = (t.gates || []).length >= 2 && t.gate_logic === "AND"
      ? t.gates.map((g) => ({ id: g.id, label: g.desc || g.id, status: "UNKNOWN", max_weight_pct: null }))
      : null;
    const requiredDays = obs.consecutive ? obs.window_business_days : 1;
    const trigger = {
      weight_basis: rule.trigger_weight_basis,
      threshold_pct: pct(t.threshold),
      observation_label: t.notes || "",
      required_days: requiredDays,
      days_above: null,
      gates,
      committee_discretion: !!t.committee_discretion,
      official_notice_status: "NONE",
      final_status: "UNDETERMINED",
      data_completeness: "MISSING",
      max_constituent: null,
      max_weight_pct: null,
      reason_ko: "②(지수비중) 데이터 미수신 → 판정 불가 (트리거는 지수비중 기준; ETF 바스켓①로 판정 안 함)",
    };

    const maxBasket = cons.length ? Math.max(...cons.map((c) => c.weight)) : null;
    const maxBasketCons = cons.length ? cons.reduce((a, b) => (b.weight > a.weight ? b : a)) : null;
    const scenario = {
      is_analytical_only: true,
      max_basket_weight_krx: maxBasket,
      max_basket_constituent: maxBasketCons ? { code: maxBasketCons.code, name: maxBasketCons.name } : null,
      distance_to_30_from_basket_pct: maxBasket != null ? r4(30 - maxBasket) : null,
      price_multiple_to_30_from_basket: priceMultipleTo30(maxBasket),
      distance_to_30_from_index_pct: null,
      price_multiple_to_30_from_index: null,
      label_ko: "내부 분석치 · 공식 트리거 판정 아님 (① 바스켓 기준 참고 게이지)",
    };

    const sel = nextSelection(rule, today);
    const reb = nextRebalance(rule, today);

    return {
      etf_code: e.etf_code, etf_name: e.etf_name, issuer: e.issuer,
      index_id: e.index_id, index_name_ko: e.index_name_ko,
      methodology_version: e.methodology_version, mapping_status: e.mapping_status,
      dates: { retrieved_at: nowISO, krx_as_of_date: asOf, price_reference_date: null,
               effective_date: reb ? reb.apply_date : null },
      weights: {
        etf_weight_krx: basket,
        index_weight_current: { ...missingW },
        index_target_weight: { ...missingW, basis: "유동시총 기준 (시총×유통물량%)" },
      },
      methodology: {
        count: { target: rule.selection.count, min: rule.selection.min, max: rule.selection.max },
        weighting_summary: (rule.weighting && rule.weighting.notes) || "",
        ceilings: ceilingLines(rule),
        return_type: rule.return_type,
        reproducible_selection: !!rule.selection.reproducible,
      },
      calendar: {
        status: rule.schedule.calendar_status,
        selection: { label: "선정 " + rule.schedule.selection.months.join("·") + "월말", next_date: sel },
        weight_fix: { label: WREF_KO[rule.schedule.regular_rebalance.weight_ref_date] || rule.schedule.regular_rebalance.weight_ref_date, next_date: reb ? reb.weight_fix_date : null },
        effective: { label: effectiveLabel(rule.schedule.regular_rebalance), next_date: reb ? reb.apply_date : null },
        note: rule.schedule.calendar_note,
      },
      trigger,
      scenario,
      provenance: {
        krx_as_of_date: asOf, krx_retrieved_at: nowISO,
        bloomberg_input_date: null, bloomberg_fields: null, bloomberg_entered_by: null,
        methodology_pdf: path.basename(rule.provenance.pdf),
        methodology_sha256: rule.provenance.sha256.slice(0, 12) + "…",
        price_reference_date: null, calc_version: "1.0",
        prior_month_substitution: false, official_notice_checked: false,
      },
    };
  });

  const out = {
    schema_version: "1.0", generated_at: nowISO, generator: "seed",
    disclaimer_ko: DISCLAIMER, freshness_thresholds_days: thr, etfs,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2), "utf8");
  console.log(`dashboard.json 생성: ${OUT}  (ETF ${etfs.length}종, 기준일 ${etfs[0].dates.krx_as_of_date})`);
  for (const e of etfs)
    console.log(`  ${e.etf_code} ${e.etf_name}: ①최대 ${e.scenario.max_basket_weight_krx}% / 트리거 ${e.trigger.final_status} / 다음선정 ${e.calendar.selection.next_date}`);
}
main();

"""SQLite → web/data/dashboard.json (데이터 계약 docs/DATA_CONTRACT.md).

② 가 없으면(MISSING) 트리거는 엔진에서 UNDETERMINED 로 강등된다(가짜값 금지).
시드(seed_dashboard.py)와 동일 스키마를 생성한다.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timezone, timedelta
from pathlib import Path

from . import db as dbmod, trigger_engine as te
from .rules import load_config, load_rule_file
from .trading_calendar import TradingCalendar
from .freshness import grade as fgrade, FRESH, STALE, MISSING

KST = timezone(timedelta(hours=9))
_REPO = Path(__file__).resolve().parents[1]
_OUT = _REPO / "web" / "data" / "dashboard.json"

DISCLAIMER = ("ETF 구성비중은 한국거래소 KRX PDF(납입자산구성내역) 기준입니다. 화면 조회시각과 "
              "구성내역 기준일·평가가격 기준일은 다를 수 있으며, 운용사 홈페이지 보유현황과 "
              "현금·미수금·파생 처리·분모·업데이트 시점 차이로 상이할 수 있습니다. 실제 매매·리밸런싱 "
              "판단 전 운용사·지수산출기관 공식 공시를 확인하십시오. 수시 트리거(30%)는 지수비중 기준이며 "
              "ETF 바스켓 비중으로 판정하지 않습니다.")


WREF_KO = {"D_close": "만기일 D 종가", "D_minus_1_close": "만기 직전일 D-1 종가",
           "D_plus_2_close": "D+2 종가", "rebalance_minus_2_bday_close": "개편일 D-2 종가"}


def _eff_label(s):
    off = s.get("offset_business_days")
    if s.get("anchor") == "option_expiry_next_week_first_bday":
        return "만기 익주 첫 영업일"
    if isinstance(off, list):
        return "만기 D+" + "·".join(map(str, off))
    if off is not None:
        return f"만기 D+{off}"
    return "만기일"


def _now():
    return datetime.now(KST).isoformat(timespec="seconds")


def _ceilings_pct(rule):
    c = rule.get("ceilings", {})
    def pct(x):
        return round(x * 100, 2) if isinstance(x, (int, float)) else None
    return {"regular": pct(c.get("regular")), "adhoc": pct(c.get("adhoc")),
            "top2_fixed": pct(c.get("top2_fixed")), "non_top2": pct(c.get("regular")) if c.get("regular_scope") == "non_top2" else None}


def _latest_as_of(conn, etf_code):
    r = conn.execute("SELECT MAX(as_of_date) FROM etf_pdf_snapshot WHERE etf_code=?",
                     (etf_code,)).fetchone()
    return r[0] if r and r[0] else None


def _basket(conn, etf_code, as_of, cal, today, thr):
    rows = conn.execute(
        """SELECT constituent_code,constituent_name,asset_type,krx_weight,rank,cash_flag,source
           FROM etf_pdf_snapshot WHERE etf_code=? AND as_of_date=? ORDER BY rank""",
        (etf_code, as_of)).fetchall()
    if not rows:
        return None
    cons, cash = [], None
    for r in rows:
        if r["cash_flag"]:
            cash = {"weight": r["krx_weight"], "name": r["constituent_name"]}
        else:
            cons.append({"code": r["constituent_code"], "name": r["constituent_name"],
                         "asset_type": r["asset_type"], "weight": r["krx_weight"], "rank": r["rank"]})
    fr, lag = fgrade(cal, date.fromisoformat(as_of), today, thr)
    return {"as_of": as_of, "source": rows[0]["source"],
            "constituents": cons, "cash": cash,
            "sum_check": round(sum((c["weight"] or 0) for c in cons) + (cash["weight"] if cash and cash["weight"] else 0), 4),
            "count": len(cons), "freshness": fr, "lag_business_days": lag}


def _index_weight(conn, index_id, weight_type, cal, today, thr):
    r = conn.execute(
        "SELECT MAX(as_of_date) FROM index_constituent_snapshot WHERE index_id=? AND weight_type=?",
        (index_id, weight_type)).fetchone()
    as_of = r[0] if r and r[0] else None
    if as_of is None:
        return {"as_of": None, "quality": MISSING, "constituents": None,
                "max_constituent": None, "max_weight": None, "freshness": MISSING}
    rows = conn.execute(
        """SELECT constituent_code,weight,quality FROM index_constituent_snapshot
           WHERE index_id=? AND as_of_date=? AND weight_type=? ORDER BY weight DESC""",
        (index_id, as_of, weight_type)).fetchall()
    cons = [{"code": x["constituent_code"], "weight": x["weight"]} for x in rows]
    fr, lag = fgrade(cal, date.fromisoformat(as_of), today, thr)
    q = rows[0]["quality"] if rows else MISSING
    return {"as_of": as_of, "quality": q, "constituents": cons,
            "max_constituent": cons[0]["code"] if cons else None,
            "max_weight": cons[0]["weight"] if cons else None, "freshness": fr,
            "lag_business_days": lag}


def _observation_from_history(conn, index_id, rule, cal, today, thr):
    """② 일별 히스토리로 트리거 observation 구성. 데이터 없으면 MISSING 표시만."""
    cur = _index_weight(conn, index_id, "current", cal, today, thr)
    obs = {"index_weight_quality": cur["quality"], "index_weight_freshness": cur["freshness"]}
    # ② 히스토리가 충분치 않으면 엔진이 UNDETERMINED 처리(연속/게이트 데이터 누락)
    # 운영에서 ② 일별 적재가 쌓이면 window_daily_max/gate_observations/month_end 를 채운다.
    return obs


def build(conn) -> dict:
    cfg = load_config()
    cal = TradingCalendar()  # 운영 시 KRX 실제 거래일 주입 권장
    today = date.today()
    thr = cfg["freshness_thresholds_days"]
    etfs_out = []
    for e in cfg["etfs"]:
        rule = load_rule_file(e["rules_file"])
        idx = e["index_id"]
        as_of = _latest_as_of(conn, e["etf_code"])
        basket = _basket(conn, e["etf_code"], as_of, cal, today, thr["krx_basket"]) if as_of else None
        w2 = _index_weight(conn, idx, "current", cal, today, thr["bloomberg_index"])
        w3 = _index_weight(conn, idx, "target", cal, today, thr["bloomberg_index"])
        w3["basis"] = "유동시총 기준 (시총×유통물량%)"
        obs = _observation_from_history(conn, idx, rule, cal, today, thr["bloomberg_index"])
        trig = te.evaluate(rule, obs)
        t = rule["adhoc_trigger"]
        trig["observation_label"] = t.get("notes", "")
        # 시나리오(내부 분석치)
        max_basket = max((c["weight"] for c in basket["constituents"]), default=None) if basket else None
        scen = {"is_analytical_only": True,
                "max_basket_weight_krx": max_basket,
                "distance_to_30_from_index_pct": (round(30 - w2["max_weight"], 4)
                                                  if w2["max_weight"] is not None else None),
                "price_multiple_to_hit_30": (te.price_multiple_to_threshold(w2["max_weight"] / 100)
                                             if w2["max_weight"] is not None else None),
                "label_ko": "내부 분석치 · 공식 트리거 판정 아님"}
        nxt_sel = cal.next_selection_date(rule, today)
        nxt_reb = cal.next_rebalance_dates(rule, today)
        etfs_out.append({
            "etf_code": e["etf_code"], "etf_name": e["etf_name"], "issuer": e["issuer"],
            "index_id": idx, "index_name_ko": e["index_name_ko"],
            "methodology_version": e["methodology_version"], "mapping_status": e["mapping_status"],
            "dates": {"retrieved_at": _now(), "krx_as_of_date": as_of,
                      "price_reference_date": None, "effective_date": (nxt_reb or {}).get("apply_date")},
            "weights": {"etf_weight_krx": basket, "index_weight_current": w2, "index_target_weight": w3},
            "methodology": {
                "count": {"target": rule["selection"].get("count"),
                          "min": rule["selection"].get("min"), "max": rule["selection"].get("max")},
                "weighting_summary": rule["weighting"].get("notes", ""),
                "ceilings": _ceilings_pct(rule),
                "return_type": rule.get("return_type"),
                "reproducible_selection": rule["selection"].get("reproducible", False)},
            "calendar": {
                "status": rule["schedule"].get("calendar_status"),
                "selection": {"label": "선정 " + "·".join(map(str, rule["schedule"]["selection"]["months"])) + "월말",
                              "next_date": nxt_sel.isoformat() if nxt_sel else None},
                "weight_fix": {"label": WREF_KO.get(rule["schedule"]["regular_rebalance"].get("weight_ref_date"),
                                                    rule["schedule"]["regular_rebalance"].get("weight_ref_date")),
                               "next_date": (nxt_reb or {}).get("weight_fix_date")},
                "effective": {"label": _eff_label(rule["schedule"]["regular_rebalance"]),
                              "next_date": (nxt_reb or {}).get("apply_date")},
                "note": rule["schedule"].get("calendar_note")},
            "trigger": trig,
            "scenario": scen,
            "provenance": {
                "krx_as_of_date": as_of, "krx_retrieved_at": _now(),
                "bloomberg_input_date": w2["as_of"], "bloomberg_fields": None, "bloomberg_entered_by": None,
                "methodology_pdf": Path(rule["provenance"]["pdf"]).name,
                "methodology_sha256": rule["provenance"]["sha256"][:12] + "…",
                "price_reference_date": None, "calc_version": "1.0",
                "prior_month_substitution": False, "official_notice_checked": False},
        })
    return {"schema_version": "1.0", "generated_at": _now(), "generator": "etl",
            "disclaimer_ko": DISCLAIMER, "freshness_thresholds_days": thr, "etfs": etfs_out}


def main(db_path=None):
    conn = dbmod.connect(db_path or dbmod.DEFAULT_DB)
    data = build(conn)
    _OUT.parent.mkdir(parents=True, exist_ok=True)
    with _OUT.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"dashboard.json 작성: {_OUT}  (ETF {len(data['etfs'])}종)")


if __name__ == "__main__":
    main()

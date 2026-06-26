"""수시(임시)변경 트리거 상태머신 (순수 함수).

하드제약:
  - 트리거 판정은 지수비중②/③로만 (ETF 바스켓①로 판정 금지) — 호출부가 ② observation 을 넣는다.
  - 연속일(5일/3일)·2중게이트는 단일 스냅샷으로 판정 불가 → 히스토리 누락이면 UNDETERMINED.
  - ② 가 MISSING/PROXY/STALE 이면 정식 판정 불가 → UNDETERMINED (신선도 강등).
  - 정량조건 충족 ≠ 공식 시행 : committee_discretion 이면 AWAITING_PROVIDER_CONFIRMATION 까지만.

상태값:
  NOT_MET / WATCH / QUANT_CONDITION_MET / AWAITING_PROVIDER_CONFIRMATION
  / ANNOUNCED / APPLIED / UNDETERMINED
"""
from __future__ import annotations

from .freshness import index_weight_is_usable_for_trigger

NOT_MET = "NOT_MET"
WATCH = "WATCH"
QUANT_CONDITION_MET = "QUANT_CONDITION_MET"
AWAITING_PROVIDER_CONFIRMATION = "AWAITING_PROVIDER_CONFIRMATION"
ANNOUNCED = "ANNOUNCED"
APPLIED = "APPLIED"
UNDETERMINED = "UNDETERMINED"

COMPLETE, PARTIAL, MISSING = "COMPLETE", "PARTIAL", "MISSING"

WATCH_MARGIN = 0.03  # 27~30% 구간을 WATCH (내부 분석치 기준)


def price_multiple_to_threshold(w: float, threshold: float = 0.30) -> float | None:
    """해당 종목만 가격 변동 가정 시 30% 도달 필요 가격배수 r = T(1-w)/(w(1-T))."""
    if w is None or w <= 0 or w >= 1:
        return None
    return (threshold * (1 - w)) / (w * (1 - threshold))


def _undetermined(rule, reason, completeness=MISSING, **extra):
    t = rule["adhoc_trigger"]
    out = {
        "weight_basis": rule["trigger_weight_basis"],
        "threshold_pct": round(t["threshold"] * 100, 2),
        "committee_discretion": bool(t.get("committee_discretion", False)),
        "official_notice_status": "NONE",
        "final_status": UNDETERMINED,
        "data_completeness": completeness,
        "days_above": None,
        "max_constituent": None,
        "max_weight_pct": None,
        "reason_ko": reason,
    }
    out.update(extra)
    return out


def _finalize(rule, *, quant_met, days_above, gates, max_code, max_w,
              completeness, official_notice, watch):
    t = rule["adhoc_trigger"]
    committee = bool(t.get("committee_discretion", False))
    # 공식 공지 우선
    notice = (official_notice or {}).get("status", "NONE")
    if notice == "APPLIED":
        status = APPLIED
    elif notice == "ANNOUNCED":
        status = ANNOUNCED
    elif quant_met:
        status = AWAITING_PROVIDER_CONFIRMATION if committee else QUANT_CONDITION_MET
    elif watch:
        status = WATCH
    else:
        status = NOT_MET
    reason = {
        APPLIED: "공식 수시변경 적용 확인",
        ANNOUNCED: "공식 수시변경 공지 확인",
        AWAITING_PROVIDER_CONFIRMATION: "정량조건 충족 — 위원회/공식 공지 대기(정량충족≠시행)",
        QUANT_CONDITION_MET: "정량조건 충족",
        WATCH: "트리거 근접(27~30% 또는 부분 연속) — 공식 판정 아님",
        NOT_MET: "정량조건 미충족",
    }[status]
    return {
        "weight_basis": rule["trigger_weight_basis"],
        "threshold_pct": round(t["threshold"] * 100, 2),
        "committee_discretion": committee,
        "official_notice_status": notice,
        "final_status": status,
        "data_completeness": completeness,
        "days_above": days_above,
        "gates": gates,
        "max_constituent": max_code,
        "max_weight_pct": round(max_w * 100, 4) if max_w is not None else None,
        "reason_ko": reason,
    }


def evaluate(rule: dict, observation: dict, *, official_notice: dict | None = None) -> dict:
    """규칙 + ② observation → 트리거 상태 dict (data_contract trigger 객체)."""
    t = rule["adhoc_trigger"]
    threshold = t["threshold"]
    quality = observation.get("index_weight_quality")
    freshness = observation.get("index_weight_freshness")

    # 1) ② 사용가능성(신선도 강등)
    if not index_weight_is_usable_for_trigger(quality, freshness):
        q = quality or "MISSING"
        return _undetermined(
            rule, f"②(지수비중) 사용 불가(quality={q}, freshness={freshness}) → 판정 불가")

    obs = t.get("observation", {})
    gates_def = t.get("gates", [])

    # 2) 2중 게이트 (K-반도체)
    if t.get("gate_logic") == "AND" and len(gates_def) >= 2:
        g_in = observation.get("gate_observations", {})
        gates_out, statuses = [], []
        for g in gates_def:
            o = g_in.get(g["id"])
            if o is None or o.get("max_weight") is None:
                st = "UNKNOWN"
            else:
                st = "MET" if o["max_weight"] > threshold else "NOT_MET"
            statuses.append(st)
            gates_out.append({"id": g["id"], "label": g.get("desc", g["id"]), "status": st,
                              "max_weight_pct": round(o["max_weight"] * 100, 4) if o and o.get("max_weight") is not None else None})
        if "UNKNOWN" in statuses:
            return _undetermined(rule, "게이트 데이터 미확보(전월말/만기일 종가) → 판정 불가",
                                 completeness=PARTIAL, gates=gates_out)
        quant_met = all(s == "MET" for s in statuses)
        # near-band watch: 어느 게이트든 27~30%
        watch = (not quant_met) and any(
            g.get("max_weight_pct") is not None and threshold * 100 - WATCH_MARGIN * 100 <= g["max_weight_pct"] < threshold * 100
            for g in gates_out)
        return _finalize(rule, quant_met=quant_met, days_above=None, gates=gates_out,
                         max_code=None, max_w=None, completeness=COMPLETE,
                         official_notice=official_notice, watch=watch)

    # 3) 연속일 윈도 (MSE 5일 / KSS 3일 / HBM 5일)
    if obs.get("consecutive"):
        required = obs["window_business_days"]
        expected = observation.get("expected_window_dates")
        series = observation.get("window_daily_max")  # [{date,max_code,max_weight}]
        if not expected or series is None:
            return _undetermined(rule, "연속조건 평가용 일별 ②비중 히스토리 미수신 → 판정 불가",
                                 required_days=required)
        by_date = {r["date"]: r for r in series if r.get("max_weight") is not None}
        if any(d not in by_date for d in expected):
            return _undetermined(rule, "연속조건 윈도 중 하루 이상 데이터 누락 → 연속조건 판정 불가",
                                 completeness=PARTIAL, required_days=required)
        days_above = sum(1 for d in expected if by_date[d]["max_weight"] > threshold)
        last = by_date[expected[-1]]
        quant_met = days_above >= required
        watch = (not quant_met) and (
            days_above >= 1 or
            (last["max_weight"] is not None and threshold - WATCH_MARGIN <= last["max_weight"] < threshold))
        out = _finalize(rule, quant_met=quant_met, days_above=days_above, gates=None,
                        max_code=last.get("max_code"), max_w=last.get("max_weight"),
                        completeness=COMPLETE, official_notice=official_notice, watch=watch)
        out["required_days"] = required
        return out

    # 4) 단일 월말 (NMS / SSC)
    me = observation.get("month_end")
    if me is None or me.get("max_weight") is None:
        return _undetermined(rule, "월말 ②비중 데이터 미수신 → 판정 불가")
    w = me["max_weight"]
    quant_met = w > threshold
    watch = (not quant_met) and (threshold - WATCH_MARGIN <= w < threshold)
    out = _finalize(rule, quant_met=quant_met, days_above=None, gates=None,
                    max_code=me.get("max_code"), max_w=w, completeness=COMPLETE,
                    official_notice=official_notice, watch=watch)
    out["required_days"] = 1
    return out

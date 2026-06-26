"""트리거 상태머신 단위 테스트 (엣지케이스 포함).

하드제약 검증:
 - ② MISSING/PROXY/STALE → UNDETERMINED
 - 연속일 윈도 하루 누락 → UNDETERMINED(PARTIAL)
 - 정량충족 + 위원회재량 → AWAITING_PROVIDER_CONFIRMATION (ANNOUNCED 아님)
 - 2중 게이트(K-반도체) 동작
"""
import pytest

from etl import trigger_engine as te
from etl.rules import load_rule_file, etf_master

RULES = {e["index_id"]: load_rule_file(e["rules_file"]) for e in etf_master()}
MSE, KSS, NHS, NMS, HBM, SSC = (RULES["FI00.WLT.MSE"], RULES["FI00.WLT.KSS"],
                                RULES["FI00.WLT.NHS"], RULES["FI00.WLT.NMS"],
                                RULES["FI00.WLT.HBM"], RULES["FI00.WLT.SSC"])

FRESH_OK = {"index_weight_quality": "RECONSTRUCTED", "index_weight_freshness": "FRESH"}


def _window(dates, weights, code="000660"):
    return {**FRESH_OK,
            "expected_window_dates": dates,
            "window_daily_max": [{"date": d, "max_code": code, "max_weight": w}
                                 for d, w in zip(dates, weights)]}


# ── ② 사용불가 → UNDETERMINED ──
def test_missing_index_weight_is_undetermined():
    r = te.evaluate(HBM, {"index_weight_quality": "MISSING", "index_weight_freshness": "MISSING"})
    assert r["final_status"] == "UNDETERMINED"
    assert r["data_completeness"] == "MISSING"


def test_proxy_quality_undetermined():
    r = te.evaluate(HBM, {"index_weight_quality": "PROXY", "index_weight_freshness": "FRESH",
                          "expected_window_dates": ["d"], "window_daily_max": [{"date": "d", "max_weight": 0.4}]})
    assert r["final_status"] == "UNDETERMINED"


def test_stale_freshness_undetermined():
    r = te.evaluate(HBM, {"index_weight_quality": "OFFICIAL", "index_weight_freshness": "STALE",
                          "expected_window_dates": ["d"], "window_daily_max": [{"date": "d", "max_weight": 0.4}]})
    assert r["final_status"] == "UNDETERMINED"


# ── 연속일 윈도 ──
def test_consecutive_all_above_quant_met_no_committee():
    dates = ["d1", "d2", "d3", "d4", "d5"]
    r = te.evaluate(HBM, _window(dates, [0.31, 0.32, 0.305, 0.33, 0.34]))
    assert r["final_status"] == "QUANT_CONDITION_MET"  # HBM 위원회 재량 아님
    assert r["days_above"] == 5 and r["required_days"] == 5


def test_consecutive_missing_day_undetermined_partial():
    dates = ["d1", "d2", "d3", "d4", "d5"]
    obs = _window(dates, [0.31, 0.32, 0.305, 0.33, 0.34])
    obs["window_daily_max"].pop(2)  # d3 누락
    r = te.evaluate(HBM, obs)
    assert r["final_status"] == "UNDETERMINED"
    assert r["data_completeness"] == "PARTIAL"


def test_consecutive_partial_above_is_watch():
    dates = ["d1", "d2", "d3", "d4", "d5"]
    r = te.evaluate(HBM, _window(dates, [0.28, 0.29, 0.305, 0.28, 0.27]))
    assert r["final_status"] == "WATCH"
    assert r["days_above"] == 1


def test_consecutive_none_above_not_met():
    dates = ["d1", "d2", "d3", "d4", "d5"]
    r = te.evaluate(HBM, _window(dates, [0.20, 0.21, 0.22, 0.19, 0.18]))
    assert r["final_status"] == "NOT_MET"


def test_kss_3day_window():
    dates = ["d1", "d2", "d3"]
    r = te.evaluate(KSS, _window(dates, [0.31, 0.32, 0.33]))
    assert r["final_status"] == "QUANT_CONDITION_MET"
    assert r["required_days"] == 3


# ── 2중 게이트 (K-반도체) ──
def test_dual_gate_both_met():
    obs = {**FRESH_OK, "gate_observations": {
        "gate_prev_monthend": {"max_weight": 0.31}, "gate_expiry": {"max_weight": 0.32}}}
    r = te.evaluate(NHS, obs)
    assert r["final_status"] == "QUANT_CONDITION_MET"
    assert all(g["status"] == "MET" for g in r["gates"])


def test_dual_gate_one_unknown_undetermined():
    obs = {**FRESH_OK, "gate_observations": {
        "gate_prev_monthend": {"max_weight": 0.31}, "gate_expiry": None}}
    r = te.evaluate(NHS, obs)
    assert r["final_status"] == "UNDETERMINED"
    assert r["data_completeness"] == "PARTIAL"


def test_dual_gate_one_not_met_is_not_met():
    obs = {**FRESH_OK, "gate_observations": {
        "gate_prev_monthend": {"max_weight": 0.31}, "gate_expiry": {"max_weight": 0.20}}}
    r = te.evaluate(NHS, obs)
    assert r["final_status"] in ("NOT_MET", "WATCH")  # 한쪽만 충족 → 미충족(또는 근접 watch)


# ── 위원회 재량 (KODEX/소부장): 정량충족 ≠ 시행 ──
def test_kodex_committee_awaits_confirmation():
    r = te.evaluate(NMS, {**FRESH_OK, "month_end": {"max_code": "005930", "max_weight": 0.31}})
    assert r["committee_discretion"] is True
    assert r["final_status"] == "AWAITING_PROVIDER_CONFIRMATION"  # ANNOUNCED 아님


def test_soboojang_committee_awaits():
    r = te.evaluate(SSC, {**FRESH_OK, "month_end": {"max_code": "042700", "max_weight": 0.305}})
    assert r["final_status"] == "AWAITING_PROVIDER_CONFIRMATION"


def test_official_notice_overrides_to_announced():
    r = te.evaluate(NMS, {**FRESH_OK, "month_end": {"max_weight": 0.31}},
                    official_notice={"status": "ANNOUNCED"})
    assert r["final_status"] == "ANNOUNCED"


def test_single_monthend_not_met():
    r = te.evaluate(NMS, {**FRESH_OK, "month_end": {"max_weight": 0.22}})
    assert r["final_status"] == "NOT_MET"


def test_single_monthend_watch_band():
    r = te.evaluate(SSC, {**FRESH_OK, "month_end": {"max_weight": 0.285}})
    assert r["final_status"] == "WATCH"


# ── 시나리오 산식 ──
def test_price_multiple_formula():
    # w=0.25, T=0.30 → r = 0.30*0.75 / (0.25*0.70) = 0.225/0.175 ≈ 1.2857
    assert te.price_multiple_to_threshold(0.25) == pytest.approx(1.285714, rel=1e-4)
    assert te.price_multiple_to_threshold(0.0) is None


def test_trigger_basis_is_index_weight_always():
    for r in RULES.values():
        assert r["trigger_weight_basis"] == "index_weight"

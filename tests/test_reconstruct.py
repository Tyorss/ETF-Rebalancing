"""비중 재구성·실링 알고리즘 단위 테스트."""
import pytest

from etl import reconstruct as rc
from etl.rules import load_rule_file, etf_master

RULES = {e["index_id"]: load_rule_file(e["rules_file"]) for e in etf_master()}


def _sum1(w):
    return sum(w.values()) == pytest.approx(1.0, abs=1e-6)


def test_apply_ceiling_basic():
    w = {"a": 0.5, "b": 0.3, "c": 0.2}
    out = rc.apply_ceiling(w, 0.4)
    assert out["a"] == pytest.approx(0.4)
    assert max(out.values()) <= 0.4 + 1e-9
    assert sum(out.values()) == pytest.approx(1.0)


def test_apply_ceiling_keeps_fixed():
    w = {"top": 0.25, "x": 0.5, "y": 0.25}
    out = rc.apply_ceiling(w, 0.25, fixed={"top"})
    # top 은 고정(재배분 대상 아님), x 는 0.25 로 제한
    assert out["top"] == pytest.approx(0.25)
    assert out["x"] <= 0.25 + 1e-9


def test_top3_equalweight_hbm():
    rule = RULES["FI00.WLT.HBM"]
    cons = [{"code": f"s{i}", "metric": 100 - i, "subindustry": "45.30.10"} for i in range(20)]
    w = rc.reconstruct_target(rule, cons)
    top3 = sorted(w, key=w.get, reverse=True)[:3]
    for c in top3:
        assert w[c] == pytest.approx(0.25)
    others = [v for k, v in w.items() if k not in top3]
    assert all(v == pytest.approx(others[0]) for v in others)  # 동일가중
    assert sum(others) == pytest.approx(0.25, abs=1e-6)
    assert _sum1(w)


def test_top3_restrict_subindustry():
    rule = RULES["FI00.WLT.HBM"]
    # 시총 최상위가 45.20.30 이면 top3 모집단에서 제외돼야 함
    cons = [{"code": "big_other", "metric": 999, "subindustry": "45.20.30"}]
    cons += [{"code": f"s{i}", "metric": 100 - i, "subindustry": "45.30.10"} for i in range(19)]
    w = rc.reconstruct_target(rule, cons)
    assert w["big_other"] != pytest.approx(0.25)  # top3 자격 없음(동일가중 잔여)


def test_float_capped_ssc_20pct():
    rule = RULES["FI00.WLT.SSC"]
    cons = [{"code": "huge", "metric": 1000}] + [{"code": f"s{i}", "metric": 50} for i in range(19)]
    w = rc.reconstruct_target(rule, cons)
    assert max(w.values()) <= 0.20 + 1e-9   # 20% 실링
    assert _sum1(w)


def test_float_capped_nhs_25pct():
    rule = RULES["FI00.WLT.NHS"]
    cons = [{"code": "huge", "metric": 1000}] + [{"code": f"s{i}", "metric": 50} for i in range(19)]
    w = rc.reconstruct_target(rule, cons)
    assert max(w.values()) <= 0.25 + 1e-9
    assert _sum1(w)


def test_nms_top2_fixed_plus_capped():
    rule = RULES["FI00.WLT.NMS"]
    cons = [{"code": "a", "metric": 500}, {"code": "b", "metric": 400}] + \
           [{"code": f"s{i}", "metric": 100} for i in range(8)]
    w = rc.reconstruct_target(rule, cons)
    top2 = sorted(w, key=w.get, reverse=True)[:2]
    for c in top2:
        assert w[c] == pytest.approx(0.25, abs=1e-6)
    assert max(w.values()) <= 0.25 + 1e-6
    assert _sum1(w)


def test_mse_top2_fixed_plus_floatmcap():
    rule = RULES["FI00.WLT.MSE"]
    cons = [{"code": "a", "metric": 500}, {"code": "b", "metric": 400}] + \
           [{"code": f"s{i}", "metric": 100} for i in range(8)]
    w = rc.reconstruct_target(rule, cons)
    top2 = sorted(w, key=w.get, reverse=True)[:2]
    assert w[top2[0]] == pytest.approx(0.25) and w[top2[1]] == pytest.approx(0.25)
    # 하위8 합 = 0.50
    rest = sum(v for k, v in w.items() if k not in top2)
    assert rest == pytest.approx(0.50, abs=1e-6)
    assert _sum1(w)


def test_kss_non_top2_15pct_cap():
    rule = RULES["FI00.WLT.KSS"]
    cons = [{"code": "a", "metric": 500}, {"code": "b", "metric": 400},
            {"code": "big", "metric": 380}] + [{"code": f"s{i}", "metric": 10} for i in range(7)]
    w = rc.reconstruct_target(rule, cons)
    top2 = sorted(w, key=w.get, reverse=True)[:2]
    non_top2_max = max(v for k, v in w.items() if k not in top2)
    assert non_top2_max <= 0.15 + 1e-6   # 비TOP2 15% 실링
    assert _sum1(w)


def test_drift_from_locked():
    locked = {"a": 0.25, "b": 0.25, "c": 0.5}
    # a 가 2배 오르고 나머지 그대로
    drifted = rc.drift_from_locked(locked, {"a": 2.0, "b": 1.0, "c": 1.0})
    # a: 0.5 / (0.5+0.25+0.5)=0.4 ; 합 1
    assert drifted["a"] == pytest.approx(0.5 / 1.25)
    assert sum(drifted.values()) == pytest.approx(1.0)

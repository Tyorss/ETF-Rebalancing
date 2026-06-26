"""Bloomberg 수동 CSV 적재 + 검증 + 품질등급 + ②/③ 재구성.

입력: bloomberg/template.csv 스키마(종목 단위). 자동화 불가 — 사람이 생성.
출력: security_market_snapshot + index_constituent_snapshot(weight_type=current②/target③).
"""
from __future__ import annotations

import csv
from pathlib import Path

from . import reconstruct
from .rules import load_rule_file, etf_master

OFFICIAL, RECONSTRUCTED, PROXY, MISSING = "OFFICIAL", "RECONSTRUCTED", "PROXY", "MISSING"


def _f(v):
    try:
        s = str(v).replace(",", "").strip()
        return float(s) if s not in ("", "-", "None") else None
    except Exception:
        return None


def _index_to_rules():
    return {e["index_id"]: e["rules_file"] for e in etf_master()}


def parse_csv(csv_path: Path) -> dict[tuple[str, str], list[dict]]:
    """(index_id, as_of_date) → [행 dict]."""
    groups: dict[tuple[str, str], list[dict]] = {}
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            idx = str(row["index_id"]).strip()
            as_of = str(row["as_of_date"]).strip()
            if not idx or not as_of:
                continue
            groups.setdefault((idx, as_of), []).append(row)
    return groups


def _float_mcap(row: dict) -> float | None:
    fmc = _f(row.get("float_market_cap"))
    if fmc is not None:
        return fmc
    ff, s, p = _f(row.get("free_float_pct")), _f(row.get("shares_outstanding")), _f(row.get("close_price"))
    iif = _f(row.get("iif"))
    iif = 1.0 if iif is None else iif
    if None not in (ff, s, p):
        ff = ff / 100.0 if ff > 1.5 else ff  # % 또는 비율 모두 허용
        return iif * ff * s * p
    return None


def grade(rows: list[dict]) -> str:
    """그룹 품질등급. 모든 행이 FF·주식수·종가(또는 float_market_cap) 보유 → RECONSTRUCTED.
    유동시총만 있는 행이 섞이면 PROXY. 필수 결측이면 MISSING."""
    if not rows:
        return MISSING
    can_recon = True
    for r in rows:
        ff, s, p = _f(r.get("free_float_pct")), _f(r.get("shares_outstanding")), _f(r.get("close_price"))
        if None in (ff, s, p):
            can_recon = False
        if _float_mcap(r) is None and _f(r.get("simple_market_cap")) is None:
            return MISSING
    return RECONSTRUCTED if can_recon else PROXY


def reconstruct_index(index_id: str, rows: list[dict]) -> dict:
    """규칙대로 ② 재구성. 반환 {quality, weights{code:pct}, max_code, max_weight_pct}."""
    rule = load_rule_file(_index_to_rules()[index_id])
    q = grade(rows)
    if q == MISSING:
        return {"quality": MISSING, "weights": None, "max_code": None, "max_weight_pct": None}

    wmeth = rule["weighting"]["method"]
    # metric 선택: 가중식에 따라 단순시총(TOP-N 순위형) 또는 유동시총
    constituents = []
    for r in rows:
        code = str(r["krx_code"]).strip()
        if wmeth == "top3_fixed_plus_equalweight":
            metric = _f(r.get("financial_score"))
            if metric is None:  # 재무스코어 없으면 단순시총 대용(근사) — 품질 강등
                metric = _f(r.get("simple_market_cap")) or _float_mcap(r) or 0.0
                q = PROXY
        elif wmeth in ("topN_fixed_plus_floatmcap_residual",
                       "top2_fixed_plus_floatmcap_capped",
                       "top2_fixed_plus_capped_redistribution"):
            # 순위는 단순시총, 잔여배분은 유동시총 — 여기선 유동시총 metric 사용(근사)
            metric = _float_mcap(r) or _f(r.get("simple_market_cap")) or 0.0
        else:  # float_marketcap_capped
            metric = _float_mcap(r) or 0.0
            if _float_mcap(r) is None:
                q = PROXY
        constituents.append({"code": code, "metric": metric,
                             "subindustry": (str(r.get("subindustry_fics")).strip() or None)})
    weights = reconstruct.reconstruct_target(rule, constituents)
    mc, mw = reconstruct.max_weight(weights)
    return {"quality": q, "weights": {k: round(v * 100, 4) for k, v in weights.items()},
            "max_code": mc, "max_weight_pct": round(mw * 100, 4) if mw is not None else None}


def ingest(conn, csv_path: Path) -> list[dict]:
    """CSV 적재 → security_market_snapshot + index_constituent_snapshot(② current)."""
    groups = parse_csv(csv_path)
    summaries = []
    for (index_id, as_of), rows in groups.items():
        for r in rows:
            conn.execute(
                """INSERT OR REPLACE INTO security_market_snapshot
                   (constituent_code, as_of_date, close_price, shares_outstanding,
                    free_float_pct, float_market_cap, simple_market_cap, iif, ff_source,
                    source_field_mnemonic)
                   VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (str(r["krx_code"]).strip(), as_of, _f(r.get("close_price")),
                 _f(r.get("shares_outstanding")), _f(r.get("free_float_pct")),
                 _float_mcap(r), _f(r.get("simple_market_cap")), _f(r.get("iif")),
                 "Bloomberg", str(r.get("source_field_mnemonic", "")).strip()))
        res = reconstruct_index(index_id, rows)
        if res["weights"]:
            # ③ target = 최신 유동시총에 지수규칙(고정·실링) 적용 = '예상 목표비중'(차기 리밸).
            # ② current(트리거용)는 여기서 만들지 않는다 — 현재 지수비중은 직전 리밸 비중을
            #   종가로 드리프트(실링 미적용)해야 하므로 별도 경로. 실링 재구성을 ②로 쓰면
            #   30% 드리프트가 실링에 가려져 트리거가 왜곡된다(하드제약 위반).
            for code, w in res["weights"].items():
                conn.execute(
                    """INSERT OR REPLACE INTO index_constituent_snapshot
                       (index_id, as_of_date, constituent_code, weight_type, weight, quality,
                        price_reference_date, source)
                       VALUES (?,?,?,?,?,?,?,?)""",
                    (index_id, as_of, code, "target", w, res["quality"], as_of, "reconstruct_floatmcap"))
        summaries.append({"index_id": index_id, "as_of": as_of, "weight_type": "target",
                          "quality": res["quality"], "max": (res["max_code"], res["max_weight_pct"])})
    conn.commit()
    return summaries

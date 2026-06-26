"""지수 비중 재구성 — 지수별 가중·실링 알고리즘 (순수 함수).

6개 지수의 가중 방식이 제각각이므로 단일 '비례 배분'으로는 절대 맞지 않는다.
각 weighting.method 별 구현:
  - topN_fixed_plus_floatmcap_residual   : MSE  (상위2 각25% + 하위 잔여 유동시총)
  - top2_fixed_plus_floatmcap_capped     : KSS  (TOP2 각25% + 나머지 유동시총 15%실링)
  - float_marketcap_capped               : NHS(25%), SSC(20%)  (유동시총 + 반복 실링)
  - top2_fixed_plus_capped_redistribution: NMS  (상위2 각25% + 나머지 25%실링 반복)
  - top3_fixed_plus_equalweight          : HBM  (상위3 각25% + 나머지 동일가중 잔여25%)

입력 constituent dict:
  {"code": str, "metric": float (시총/유동시총/재무스코어 등 정렬·배분용),
   "subindustry": str|None (HBM top3 모집단 제한 45.30.10 판정용)}
반환: {code: weight_fraction}  (합 ≈ 1.0)

주의: '목표/재구성 비중(③)'을 만드는 함수다. 공시 비중(②)을 앵커로 쓰는 경우는
drift_from_locked() 로 종가 드리프트만 적용한다.
"""
from __future__ import annotations

EPS = 1e-12


def _normalize(weights: dict[str, float]) -> dict[str, float]:
    s = sum(weights.values())
    if s <= EPS:
        raise ValueError("정규화 분모가 0 — 입력 metric 합이 0입니다.")
    return {k: v / s for k, v in weights.items()}


def _floatmcap_proportional(items: list[dict], budget: float,
                            exclude: set[str] | None = None) -> dict[str, float]:
    exclude = exclude or set()
    pool = [c for c in items if c["code"] not in exclude]
    total = sum(c["metric"] for c in pool)
    if total <= EPS:
        return {c["code"]: 0.0 for c in pool}
    return {c["code"]: budget * c["metric"] / total for c in pool}


def apply_ceiling(weights: dict[str, float], cap: float,
                  fixed: set[str] | None = None) -> dict[str, float]:
    """반복 실링: cap 초과분을 미고정·미상한 종목에 (현 비중 비례) 재배분.

    fixed 종목(고정 25% 등)은 cap 적용·재배분 대상에서 제외한다.
    """
    fixed = fixed or set()
    w = dict(weights)
    for _ in range(200):
        over = {k: v for k, v in w.items() if k not in fixed and v > cap + EPS}
        if not over:
            break
        excess = sum(v - cap for v in over.values())
        for k in over:
            w[k] = cap
        receivers = {k: v for k, v in w.items()
                     if k not in fixed and k not in over and v < cap - EPS}
        base = sum(receivers.values())
        if base <= EPS:
            # 받을 종목이 없으면 균등 분배(엣지) — 무한루프 방지
            n = len([k for k in w if k not in fixed and k not in over])
            if n == 0:
                break
            for k in w:
                if k not in fixed and k not in over:
                    w[k] += excess / n
            continue
        for k, v in receivers.items():
            w[k] = v + excess * v / base
    return w


def reconstruct_target(rule: dict, constituents: list[dict]) -> dict[str, float]:
    """규칙 + 구성종목 metric → 목표 비중(③). 합 ≈ 1.0."""
    wmeth = rule["weighting"]["method"]
    ceilings = rule.get("ceilings", {})

    if wmeth == "topN_fixed_plus_floatmcap_residual":
        n = rule["weighting"]["top_n"]
        each = rule["weighting"]["top_n_weight_each"]
        ranked = sorted(constituents, key=lambda c: c["metric"], reverse=True)
        top = {c["code"] for c in ranked[:n]}
        residual = 1.0 - n * each
        w = {c: each for c in top}
        w.update(_floatmcap_proportional(ranked, residual, exclude=top))
        return w

    if wmeth in ("top2_fixed_plus_floatmcap_capped", "top2_fixed_plus_capped_redistribution"):
        each = rule["weighting"]["top_n_weight_each"]  # 0.25
        ranked = sorted(constituents, key=lambda c: c["metric"], reverse=True)
        top = {c["code"] for c in ranked[:2]}
        residual = 1.0 - 2 * each  # 0.50
        rest = _floatmcap_proportional(ranked, residual, exclude=top)
        # 나머지에 실링 적용 (KSS=0.15, NMS=0.25). 실링은 '지수 전체 비중' 기준이므로
        # residual 스케일에서 cap 을 환산해 적용한 뒤 합산.
        cap = ceilings.get("regular")
        if cap is not None and rest:
            rest = apply_ceiling(rest, cap)
            # 실링 후 합이 residual 과 어긋날 수 있어 residual 로 재정규화
            s = sum(rest.values())
            if s > EPS:
                rest = {k: v * residual / s for k, v in rest.items()}
                rest = apply_ceiling(rest, cap)  # 재정규화로 cap 초과 시 1회 더
        w = {c: each for c in top}
        w.update(rest)
        return w

    if wmeth == "float_marketcap_capped":
        cap = ceilings.get("regular")
        w = _floatmcap_proportional(constituents, 1.0)
        if cap is not None:
            w = apply_ceiling(w, cap)
        return w

    if wmeth == "top3_fixed_plus_equalweight":
        each = rule["weighting"]["top_n_weight_each"]  # 0.25
        restrict = rule["weighting"].get("top_n_universe_restrict")
        # top3 모집단 제한(예: 45.30.10)
        eligible = [c for c in constituents
                    if restrict is None or c.get("subindustry") == restrict]
        ranked = sorted(eligible, key=lambda c: c["metric"], reverse=True)
        top = {c["code"] for c in ranked[:3]}
        residual = 1.0 - 3 * each  # 0.25
        others = [c for c in constituents if c["code"] not in top]
        ew = (residual / len(others)) if others else 0.0
        w = {c: each for c in top}
        for c in others:
            w[c["code"]] = ew
        return w

    raise ValueError(f"미구현 weighting.method: {wmeth}")


def drift_from_locked(locked_weights: dict[str, float],
                      price_factor: dict[str, float]) -> dict[str, float]:
    """직전 리밸 시점 고정비중(③/②)을 종가 드리프트시켜 현재 비중(②proxy) 산출.

    price_factor[code] = 현재가 / 리밸기준일가 (수익률 배수).
    w_i' = w_i * f_i / Σ(w_j * f_j).  (고정/실링은 리밸 *시점* 제약이므로 드리프트엔 미적용)
    """
    drifted = {k: locked_weights[k] * price_factor.get(k, 1.0) for k in locked_weights}
    return _normalize(drifted)


def max_weight(weights: dict[str, float]) -> tuple[str | None, float | None]:
    if not weights:
        return None, None
    k = max(weights, key=weights.get)
    return k, weights[k]

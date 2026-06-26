"""방법론 규칙 JSON 로더·검증.

methodology_rules/{index_id}/{version}.json 을 읽어, effective_from 기준으로
주어진 날짜에 적용할 규칙을 선택한다(룰 버저닝).
"""
from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

_REPO = Path(__file__).resolve().parents[1]
_RULES_DIR = _REPO / "methodology_rules"
_CONFIG = _REPO / "config" / "etfs.json"

# 규칙 JSON 필수 키 — 누락 시 즉시 실패(추정으로 채우지 않음)
_REQUIRED_TOP = ["index_id", "methodology_version", "effective_from", "weighting",
                 "ceilings", "schedule", "adhoc_trigger", "trigger_weight_basis"]


def load_config() -> dict[str, Any]:
    with _CONFIG.open(encoding="utf-8") as f:
        return json.load(f)


def etf_master() -> list[dict[str, Any]]:
    """6종 ETF 마스터(범위 내). 코드는 문자열 그대로."""
    return load_config()["etfs"]


def _validate(rule: dict[str, Any], path: Path) -> None:
    missing = [k for k in _REQUIRED_TOP if k not in rule]
    if missing:
        raise ValueError(f"규칙 파일 필수 키 누락 {path.name}: {missing}")
    if rule["trigger_weight_basis"] != "index_weight":
        raise ValueError(
            f"{path.name}: trigger_weight_basis 는 반드시 'index_weight' "
            f"(ETF 바스켓①로 트리거 판정 금지) — got {rule['trigger_weight_basis']!r}")


def load_rule_file(rel_path: str) -> dict[str, Any]:
    p = _REPO / rel_path
    with p.open(encoding="utf-8") as f:
        rule = json.load(f)
    _validate(rule, p)
    return rule


def all_versions(index_id: str) -> list[dict[str, Any]]:
    d = _RULES_DIR / index_id
    if not d.exists():
        raise FileNotFoundError(f"규칙 디렉터리 없음: {d}")
    out = []
    for p in sorted(d.glob("*.json")):
        with p.open(encoding="utf-8") as f:
            r = json.load(f)
        _validate(r, p)
        out.append(r)
    return out


def rule_for(index_id: str, as_of: date | None = None) -> dict[str, Any]:
    """as_of 날짜에 유효한(effective_from <= as_of 중 최신) 규칙을 반환.

    as_of=None 이면 가장 최신 버전. 과거 재구성 시 KODEX처럼 effective_from
    분기점 이전이면 해당 시점 규칙이 없을 수 있으며, 이 경우 ValueError 로
    명시 실패(추정 금지) — 호출부에서 '구 방법론 미확보'로 처리해야 한다.
    """
    versions = all_versions(index_id)
    versions.sort(key=lambda r: r["effective_from"])
    if as_of is None:
        return versions[-1]
    eligible = [r for r in versions if date.fromisoformat(r["effective_from"]) <= as_of]
    if not eligible:
        earliest = versions[0]["effective_from"]
        raise ValueError(
            f"{index_id}: {as_of} 에 적용할 규칙 없음 "
            f"(최초 effective_from={earliest}). 구 방법론 미확보 → 재구성 불가.")
    return eligible[-1]


if __name__ == "__main__":  # 빠른 점검
    for e in etf_master():
        r = load_rule_file(e["rules_file"])
        print(f"{e['etf_code']:>6}  {r['index_id']:<14}  {r['methodology_version']:<5}  "
              f"정기실링={r['ceilings'].get('regular')}  수시실링={r['ceilings'].get('adhoc')}  "
              f"effective_from={r['effective_from']}")

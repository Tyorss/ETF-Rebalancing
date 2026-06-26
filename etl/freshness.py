"""신선도 강등 — 엔진 레벨에서 강제(UI 표시만으로 끝내지 않는다).

소스별 기준일이 임계(영업일)를 초과해 오래되면 해당 데이터를 STALE 로,
②(지수비중) 입력이 임계 초과면 트리거 판정을 자동 UNDETERMINED 로 강등한다.
"""
from __future__ import annotations

from datetime import date

from .trading_calendar import TradingCalendar

FRESH = "FRESH"
STALE = "STALE"
MISSING = "MISSING"


def business_days_between(cal: TradingCalendar, start: date, end: date) -> int:
    """start(미포함)~end(포함) 사이 거래일 수. start>end 면 음수 부호."""
    if start == end:
        return 0
    sign = 1 if end > start else -1
    lo, hi = (start, end) if end > start else (end, start)
    n, cur = 0, lo
    while cur < hi:
        cur = cal.next_trading_day(cur)
        n += 1
    return sign * n


def grade(cal: TradingCalendar, as_of: date | None, today: date,
          threshold_days: int) -> tuple[str, int | None]:
    """(상태, 지연영업일) 반환. as_of None → (MISSING, None)."""
    if as_of is None:
        return MISSING, None
    lag = business_days_between(cal, as_of, today)
    lag = max(lag, 0)
    return (STALE if lag > threshold_days else FRESH), lag


def index_weight_is_usable_for_trigger(quality: str | None, freshness: str | None) -> bool:
    """② 가 트리거 정식 판정에 쓸 수 있는 상태인지.

    OFFICIAL/RECONSTRUCTED 이고 FRESH 일 때만 True. PROXY/MISSING 또는 STALE 이면
    트리거는 UNDETERMINED 로 강등되어야 한다.
    """
    if quality not in ("OFFICIAL", "RECONSTRUCTED"):
        return False
    if freshness != FRESH:
        return False
    return True

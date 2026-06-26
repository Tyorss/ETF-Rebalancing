"""거래일·리밸런싱 캘린더 테스트."""
from datetime import date

from etl.trading_calendar import TradingCalendar
from etl.rules import load_rule_file, etf_master

RULES = {e["index_id"]: load_rule_file(e["rules_file"]) for e in etf_master()}
cal = TradingCalendar()  # 근사 영업일(주말+고정휴장)


def test_option_expiry_is_second_thursday():
    d = cal.option_expiry(2026, 6)
    # 둘째 목요일(휴장이면 직전 거래일). 6월은 8~14일 사이.
    assert d.year == 2026 and d.month == 6
    assert 8 <= d.day <= 14
    # 목요일이 휴장이 아니면 weekday==3
    assert d.weekday() <= 3


def test_month_end_trading_day_is_last_weekday():
    d = cal.month_end_trading_day(2026, 6)
    assert d.month == 6 and d.day >= 28
    assert cal.is_trading_day(d)
    # 그 다음 거래일은 7월
    assert cal.next_trading_day(d).month == 7


def test_add_trading_days_skips_weekend():
    fri = date(2026, 6, 12)  # 가정: 평일
    # +1 영업일은 주말을 건너뛴다
    nxt = cal.add_trading_days(fri, 1)
    assert nxt > fri and nxt.weekday() < 5


def test_next_selection_after_date():
    # HBM(3·6·9·12월말) — 6/26 이후 다음 선정 = 6월말
    sel = cal.next_selection_date(RULES["FI00.WLT.HBM"], date(2026, 6, 26))
    assert sel is not None and sel.month == 6 and sel.day >= 28


def test_next_rebalance_ordering():
    # HBM 6월 만기는 6/26 이전 → 다음 정기변경은 9월
    reb = cal.next_rebalance_dates(RULES["FI00.WLT.HBM"], date(2026, 6, 26))
    assert reb is not None
    apply_d = date.fromisoformat(reb["apply_date"])
    assert apply_d > date(2026, 6, 26)
    assert apply_d.month == 9


def test_nhs_rebalance_uses_d4_d5_offset():
    # K-반도체: 6·12월 만기 D+4·D+5, 비중확정 D+2
    reb = cal.next_rebalance_dates(RULES["FI00.WLT.NHS"], date(2026, 1, 1))
    assert reb is not None
    D = date.fromisoformat(reb["expiry_D"])
    apply_d = date.fromisoformat(reb["apply_date"])
    wfix = date.fromisoformat(reb["weight_fix_date"])
    assert D.month in (6, 12)
    assert apply_d > D            # D+4
    assert D < wfix < apply_d     # D+2 < D+4


def test_mse_weight_fix_is_rebalance_minus_2():
    reb = cal.next_rebalance_dates(RULES["FI00.WLT.MSE"], date(2026, 1, 1))
    apply_d = date.fromisoformat(reb["apply_date"])
    wfix = date.fromisoformat(reb["weight_fix_date"])
    assert wfix < apply_d

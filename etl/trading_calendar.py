"""거래일·리밸런싱 캘린더 계산 (순수 함수).

- 영업일(거래일) 판정: 기본은 주말+고정 휴장일 근사. 실제 KRX 거래일을 주입할 수 있도록
  TradingCalendar(trading_days=[...]) 훅 제공(pykrx로 수집한 실제 거래일 권장).
- 한국 주가지수 선물옵션 만기일 = 매월 둘째 목요일.
- 리밸런싱 일정/비중확정 기준일 계산은 규칙 JSON 의 schedule 을 해석.

주의: 트리거의 '연속 N영업일'·'전월말/만기일 게이트' 등 날짜 의존 판정은 반드시
실제 거래일 기준이어야 하므로, 운영 시 TradingCalendar 에 KRX 실제 거래일을 주입한다.
"""
from __future__ import annotations

from datetime import date, timedelta

# 최소 고정 휴장일(연도 갱신 필요). 실제 운영은 KRX 거래일 주입으로 대체.
_FIXED_HOLIDAYS_APPROX = {
    # 신정/삼일절/어린이날/현충일/광복절/개천절/한글날/성탄절 등 — 근사치.
    (1, 1), (3, 1), (5, 5), (6, 6), (8, 15), (10, 3), (10, 9), (12, 25),
}


class TradingCalendar:
    def __init__(self, trading_days: list[date] | None = None):
        # trading_days 가 주어지면 그것이 진실의 원천. 없으면 근사 영업일.
        self._set = set(trading_days) if trading_days else None
        self._sorted = sorted(self._set) if self._set else None

    def is_trading_day(self, d: date) -> bool:
        if self._set is not None:
            return d in self._set
        if d.weekday() >= 5:  # 토(5)·일(6)
            return False
        if (d.month, d.day) in _FIXED_HOLIDAYS_APPROX:
            return False
        return True

    def prev_trading_day(self, d: date) -> date:
        cur = d - timedelta(days=1)
        for _ in range(15):
            if self.is_trading_day(cur):
                return cur
            cur -= timedelta(days=1)
        raise RuntimeError(f"직전 거래일 탐색 실패: {d}")

    def next_trading_day(self, d: date) -> date:
        cur = d + timedelta(days=1)
        for _ in range(15):
            if self.is_trading_day(cur):
                return cur
            cur += timedelta(days=1)
        raise RuntimeError(f"다음 거래일 탐색 실패: {d}")

    def add_trading_days(self, d: date, n: int) -> date:
        """d 로부터 n 영업일 이동(n>0 미래, n<0 과거, n==0 그대로 보정)."""
        if n == 0:
            return d if self.is_trading_day(d) else self.prev_trading_day(d)
        step = self.next_trading_day if n > 0 else self.prev_trading_day
        cur = d
        for _ in range(abs(n)):
            cur = step(cur)
        return cur

    def month_end_trading_day(self, year: int, month: int) -> date:
        """해당 월 마지막 거래일."""
        if month == 12:
            nxt = date(year + 1, 1, 1)
        else:
            nxt = date(year, month + 1, 1)
        d = nxt - timedelta(days=1)
        while not self.is_trading_day(d):
            d -= timedelta(days=1)
        return d

    def option_expiry(self, year: int, month: int) -> date:
        """주가지수 선물옵션 만기일 = 둘째 목요일(휴장이면 직전 거래일)."""
        d = date(year, month, 1)
        thursdays = 0
        while True:
            if d.weekday() == 3:  # 목요일
                thursdays += 1
                if thursdays == 2:
                    break
            d += timedelta(days=1)
        while not self.is_trading_day(d):
            d = self.prev_trading_day(d)
        return d

    # ── 규칙 schedule 해석 ──
    def next_selection_date(self, rule: dict, after: date) -> date | None:
        months = rule["schedule"]["selection"]["months"]
        for y in (after.year, after.year + 1):
            for m in sorted(months):
                me = self.month_end_trading_day(y, m)
                if me > after:
                    return me
        return None

    def next_rebalance_dates(self, rule: dict, after: date) -> dict | None:
        """다음 정기변경의 (만기일 D, 적용일, 비중확정일)을 규칙대로 계산."""
        sch = rule["schedule"]["regular_rebalance"]
        months = sch["months"]
        offset = sch.get("offset_business_days")
        for y in (after.year, after.year + 1):
            for m in sorted(months):
                D = self.option_expiry(y, m)
                # 적용일
                if isinstance(offset, list):  # K-반도체 D+4·D+5
                    apply_date = self.add_trading_days(D, offset[0])
                elif sch.get("anchor") == "option_expiry_next_week_first_bday":
                    apply_date = self._first_bday_next_week(D)
                elif offset is not None:
                    apply_date = self.add_trading_days(D, offset)
                else:
                    apply_date = D
                if apply_date <= after:
                    continue
                wref = self._weight_ref_date(sch.get("weight_ref_date"), D, apply_date)
                return {"expiry_D": D.isoformat(),
                        "apply_date": apply_date.isoformat(),
                        "weight_fix_date": wref.isoformat() if wref else None}
        return None

    def _first_bday_next_week(self, d: date) -> date:
        # 만기일 익주 첫 영업일(= 다음 주 월요일 이후 첫 거래일)
        days_to_mon = (7 - d.weekday()) % 7
        days_to_mon = days_to_mon or 7
        nxt_mon = d + timedelta(days=days_to_mon)
        while not self.is_trading_day(nxt_mon):
            nxt_mon = self.next_trading_day(nxt_mon)
        return nxt_mon

    def _weight_ref_date(self, spec: str | None, D: date, apply_date: date) -> date | None:
        if spec is None:
            return None
        if spec == "D_close":
            return D
        if spec == "D_minus_1_close":
            return self.prev_trading_day(D)
        if spec == "D_plus_2_close":
            return self.add_trading_days(D, 2)
        if spec == "rebalance_minus_2_bday_close":
            return self.add_trading_days(apply_date, -2)
        if spec in ("month_end_close", "month_end_T_close", "month_end_D_close", "T_close"):
            return None  # 수시용 — 정기 계산에서는 미사용
        return None

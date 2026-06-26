"""KRXAdapter 추상 인터페이스 + 공용 타입."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


class AdapterError(RuntimeError):
    """수집 실패. 빈 DataFrame 은 '0건'이 아니라 이 오류로 처리한다."""


@dataclass(frozen=True)
class EtfPdfRow:
    etf_code: str            # 문자열
    as_of_date: str          # YYYY-MM-DD (KRX 기준일, 통상 T-1)
    constituent_code: str
    constituent_name: str
    asset_type: str          # 종목/현금성/선물/ETF
    quantity_per_cu: float | None
    evaluation_amount: float | None
    krx_weight: float | None  # %
    cash_flag: bool
    rank: int | None


class KRXAdapter(ABC):
    name: str = "base"

    @abstractmethod
    def trading_days(self, start: str, end: str, etf_code: str) -> list[str]:
        """ETF 실제 거래일(YYYY-MM-DD) 목록. 주말·휴장 자동 제외."""

    @abstractmethod
    def etf_pdf(self, etf_code: str, ymd: str) -> list[EtfPdfRow]:
        """특정 일자(ymd=YYYYMMDD)의 ETF 납입자산구성내역.

        빈 결과는 AdapterError 로 올려 폴백을 유도한다(0건으로 처리 금지).
        """

    @abstractmethod
    def etf_net_asset(self, etf_code: str, ymd: str) -> int | None:
        """ETF 순자산총액(원). 미제공/0 은 None."""

    def close(self) -> None:  # 선택적
        pass

"""pykrx 기반 KRX 어댑터.

주의(SPEC §5):
  - 날짜 생략 금지(항상 명시 전달)
  - 빈 DataFrame 은 0건이 아니라 AdapterError
  - 현금성(010010/KRD010010001) 라벨 고정
"""
from __future__ import annotations

from .krx_base import KRXAdapter, EtfPdfRow, AdapterError

_CASH = {"010010", "KRD010010001", "CASH00000001"}


def _to_iso(ymd: str) -> str:
    return f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}"


class PykrxAdapter(KRXAdapter):
    name = "pykrx"

    def __init__(self):
        try:
            from pykrx import stock  # noqa: F401
        except Exception as e:  # pragma: no cover - 환경 의존
            raise AdapterError(f"pykrx 임포트 실패(미설치?): {e}")
        from pykrx import stock
        self._stock = stock

    def trading_days(self, start: str, end: str, etf_code: str) -> list[str]:
        df = self._stock.get_etf_ohlcv_by_date(start, end, etf_code)
        if df is None or df.empty:
            raise AdapterError(f"{etf_code} 거래일 데이터 없음 ({start}~{end})")
        return [d.strftime("%Y-%m-%d") for d in df.index]

    def _name(self, code: str) -> str:
        if code in _CASH:
            return "원화현금/기타"
        try:
            n = self._stock.get_market_ticker_name(code)
            return n if isinstance(n, str) and n else str(code)
        except Exception:
            return str(code)

    def etf_pdf(self, etf_code: str, ymd: str) -> list[EtfPdfRow]:
        pdf = self._stock.get_etf_portfolio_deposit_file(etf_code, ymd)  # 날짜 명시
        if pdf is None or getattr(pdf, "empty", True):
            # 빈 DataFrame → 오류(폴백 유도). 0건으로 처리하지 않는다.
            raise AdapterError(f"{etf_code} {ymd} PDF 빈 결과 — pykrx 로그인/일자 확인 필요")
        pdf = pdf.reset_index().rename(columns={pdf.reset_index().columns[0]: "종목코드"})
        rows: list[EtfPdfRow] = []
        for i, r in pdf.iterrows():
            code = str(r["종목코드"]).strip()
            cash = code in _CASH
            w = r.get("비중")
            rows.append(EtfPdfRow(
                etf_code=etf_code, as_of_date=_to_iso(ymd),
                constituent_code=code, constituent_name=self._name(code),
                asset_type="현금성" if cash else "종목",
                quantity_per_cu=_num(r.get("계약수")),
                evaluation_amount=_num(r.get("금액")),
                krx_weight=_num(w),
                cash_flag=cash, rank=int(i) + 1))
        return rows

    def etf_net_asset(self, etf_code: str, ymd: str) -> int | None:
        try:
            from pykrx.website.krx.etx.core import 개별종목시세_ETF
            isin = self._stock.get_etf_isin(etf_code)
            raw = 개별종목시세_ETF().fetch(ymd, ymd, isin)
            if raw is None or getattr(raw, "empty", True):
                return None
            v = str(raw.iloc[0]["INVSTASST_NETASST_TOTAMT"]).replace(",", "").strip()
            return int(v) if v.isdigit() and v != "0" else None
        except Exception:
            return None


def _num(v):
    try:
        if v is None:
            return None
        s = str(v).replace(",", "").strip()
        return float(s) if s not in ("", "-") else None
    except Exception:
        return None

"""KRX Data Marketplace OTP/POST 폴백 어댑터.

pykrx 실패 시 data.krx.co.kr 의 getJsonData.cmd(JSON) 흐름을 직접 호출한다.
pykrx 와 동일한 메커니즘이지만 라이브러리 종속을 제거하기 위한 독립 구현.

⚠️ CONFIRMATION_REQUIRED: ETF 납입자산구성내역(PDF)의 정확한 `bld` 식별자는
KRX 가 비공개로 변경할 수 있어, 운영 전 1회 확인이 필요하다(pykrx 소스의
`etx` 모듈 bld 또는 브라우저 개발자도구 네트워크 탭에서 확인).
아래 _BLD_ETF_PDF 는 그 자리표시자이며, 실행 시 확인된 값으로 교체한다.
이 어댑터는 bld 가 확정되지 않으면 AdapterError 로 명시 실패한다(추정 호출 금지).
"""
from __future__ import annotations

from .krx_base import KRXAdapter, EtfPdfRow, AdapterError

_BASE = "http://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
_REFERER = "http://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd"
_CASH = {"010010", "KRD010010001", "CASH00000001"}

# 확인 필요: 운영 전 실제 bld 로 교체. None 이면 어댑터가 명시 실패한다.
_BLD_ETF_PDF: str | None = None
_BLD_ETF_TRADING_DAYS: str | None = None


class KrxOtpAdapter(KRXAdapter):
    name = "krx_otp"

    def __init__(self, bld_etf_pdf: str | None = _BLD_ETF_PDF):
        try:
            import requests  # noqa: F401
        except Exception as e:  # pragma: no cover
            raise AdapterError(f"requests 미설치: {e}")
        import requests
        self._bld = bld_etf_pdf
        self._s = requests.Session()
        self._s.headers.update({
            "User-Agent": "Mozilla/5.0",
            "Referer": _REFERER,
            "X-Requested-With": "XMLHttpRequest",
        })

    def _post(self, payload: dict) -> dict:
        try:
            r = self._s.post(_BASE, data=payload, timeout=30)
            r.raise_for_status()
            return r.json()
        except Exception as e:
            raise AdapterError(f"KRX OTP POST 실패: {e}")

    def trading_days(self, start: str, end: str, etf_code: str) -> list[str]:
        # 거래일은 pykrx 우선. OTP 단독 거래일 조회 bld 미확정이므로 명시 실패.
        raise AdapterError("KrxOtpAdapter.trading_days: bld 미확정(CONFIRMATION_REQUIRED). "
                           "거래일은 pykrx 어댑터를 사용하세요.")

    def etf_pdf(self, etf_code: str, ymd: str) -> list[EtfPdfRow]:
        if not self._bld:
            raise AdapterError(
                "ETF PDF bld 미확정(CONFIRMATION_REQUIRED). "
                "krx_otp._BLD_ETF_PDF 를 확인된 값으로 설정 후 사용하세요.")
        payload = {"bld": self._bld, "locale": "ko_KR", "isuCd": etf_code, "trdDd": ymd}
        data = self._post(payload)
        rows_raw = data.get("output") or data.get("OutBlock_1") or []
        if not rows_raw:
            raise AdapterError(f"{etf_code} {ymd} OTP 빈 결과")
        out: list[EtfPdfRow] = []
        for i, r in enumerate(rows_raw):
            code = str(r.get("ISU_CD") or r.get("isuCd") or "").strip()
            cash = code in _CASH
            out.append(EtfPdfRow(
                etf_code=etf_code, as_of_date=f"{ymd[:4]}-{ymd[4:6]}-{ymd[6:8]}",
                constituent_code=code, constituent_name=str(r.get("ISU_NM") or "").strip(),
                asset_type="현금성" if cash else "종목",
                quantity_per_cu=_num(r.get("CMPST_ISU_CU1_SHRS")),
                evaluation_amount=_num(r.get("CMPST_AMT")),
                krx_weight=_num(r.get("COMPST_RTO")),
                cash_flag=cash, rank=i + 1))
        return out

    def etf_net_asset(self, etf_code: str, ymd: str) -> int | None:
        return None  # OTP 순자산총액 bld 미확정 — pykrx 사용 권장


def _num(v):
    try:
        if v is None:
            return None
        s = str(v).replace(",", "").strip()
        return float(s) if s not in ("", "-") else None
    except Exception:
        return None

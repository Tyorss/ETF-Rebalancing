"""KRX 수집 어댑터 — 한 라이브러리에 종속되지 않도록 인터페이스 분리.

KRXAdapter(추상) ← PykrxAdapter, KrxOtpAdapter
collect_krx 는 우선 pykrx, 실패(빈 DataFrame 포함) 시 OTP/POST 로 폴백한다.
"""
from .krx_base import KRXAdapter, EtfPdfRow, AdapterError

__all__ = ["KRXAdapter", "EtfPdfRow", "AdapterError"]

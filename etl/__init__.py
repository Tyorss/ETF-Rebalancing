"""반도체 ETF 리밸런싱/수시트리거 모니터링 — ETL 패키지.

데이터 평면:
  - 자동(KRX·시세): collect_krx + adapters  → SQLite
  - 수동(Bloomberg): bloomberg_ingest        → SQLite
  - 계산: reconstruct(비중 재구성) → trigger_engine(상태머신) → export_dashboard(JSON)

원칙(BUILD_DIRECTIVE 하드제약):
  - 목데이터 금지 (None=데이터없음, 0=실제0)
  - 모든 코드 문자열, 지수ID(FI00.WLT.*)가 기본키
  - 30% 트리거는 지수비중②/③로만 (ETF 바스켓①로 판정 금지)
"""

__version__ = "1.0.0"
CALC_VERSION = "1.0"

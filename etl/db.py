"""SQLite 스키마 + 마이그레이션 (개발 단계 원천 진실).

규모가 작아(6 ETF × 일별) SQLite 로 충분. 여기서 dashboard.json 을 export 한다.
모든 코드 컬럼은 TEXT (문자열) — 0167A0 같은 선행0·알파벳 보존.
"""
from __future__ import annotations

import sqlite3
from pathlib import Path

_REPO = Path(__file__).resolve().parents[1]
DEFAULT_DB = _REPO / "data" / "etf_monitor.sqlite"

SCHEMA_VERSION = 1

_SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY, value TEXT
);

-- ETF 마스터 (config/etfs.json 미러)
CREATE TABLE IF NOT EXISTS etf_master (
  etf_code TEXT PRIMARY KEY,          -- 문자열
  etf_name TEXT NOT NULL,
  issuer TEXT,
  isin TEXT,
  index_id TEXT NOT NULL,             -- FI00.WLT.* (기본키 역할)
  index_name_ko TEXT,
  methodology_version TEXT,
  mapping_status TEXT,
  backfill_from TEXT
);

-- 방법론 마스터 (룰 버저닝)
CREATE TABLE IF NOT EXISTS methodology_master (
  index_id TEXT NOT NULL,
  methodology_version TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  return_type TEXT,
  rules_json TEXT,                    -- 규칙 원문 스냅샷
  pdf_sha256 TEXT,
  PRIMARY KEY (index_id, methodology_version, effective_from)
);

-- ① ETF PDF(납입자산구성내역) 스냅샷 — KRX
CREATE TABLE IF NOT EXISTS etf_pdf_snapshot (
  etf_code TEXT NOT NULL,
  as_of_date TEXT NOT NULL,           -- krx_as_of_date
  constituent_code TEXT NOT NULL,
  constituent_name TEXT,
  asset_type TEXT,                    -- 종목/현금성/선물/ETF
  quantity_per_cu REAL,
  evaluation_amount REAL,
  krx_weight REAL,                    -- % (null=없음, 0=실제0)
  cash_flag INTEGER DEFAULT 0,
  rank INTEGER,
  source TEXT,                        -- KRX|funetf
  retrieved_at_kst TEXT,
  raw_response_hash TEXT,
  fetch_status TEXT,
  PRIMARY KEY (etf_code, as_of_date, constituent_code)
);

-- 운용사 홈페이지 보유현황 (대조용)
CREATE TABLE IF NOT EXISTS issuer_holding_snapshot (
  etf_code TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  constituent_code TEXT NOT NULL,
  weight REAL,
  retrieved_at_kst TEXT,
  PRIMARY KEY (etf_code, as_of_date, constituent_code)
);

-- ②/③ 지수 구성종목 비중 (weight_type 으로 구분)
--   weight_type: current(②) | target(③)
--   quality: OFFICIAL | RECONSTRUCTED | PROXY | MISSING
CREATE TABLE IF NOT EXISTS index_constituent_snapshot (
  index_id TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  constituent_code TEXT NOT NULL,
  weight_type TEXT NOT NULL,
  weight REAL,
  quality TEXT,
  price_reference_date TEXT,
  source TEXT,                        -- Bloomberg|FnGuide|reconstruct
  PRIMARY KEY (index_id, as_of_date, constituent_code, weight_type)
);

-- 종목 시세/재무 (Bloomberg 수동 + KRX)
CREATE TABLE IF NOT EXISTS security_market_snapshot (
  constituent_code TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  close_price REAL,
  shares_outstanding REAL,
  free_float_pct REAL,               -- FnGuide FF 또는 Bloomberg FF
  float_market_cap REAL,
  simple_market_cap REAL,
  iif REAL,                          -- 지수포함가중치
  ff_source TEXT,                    -- FnGuide|Bloomberg
  source_field_mnemonic TEXT,
  PRIMARY KEY (constituent_code, as_of_date)
);

CREATE TABLE IF NOT EXISTS corporate_action (
  constituent_code TEXT NOT NULL,
  ex_date TEXT NOT NULL,
  action_type TEXT,                  -- 유상증자/CB전환/분할/합병/자사주소각 등
  detail TEXT,
  PRIMARY KEY (constituent_code, ex_date, action_type)
);

CREATE TABLE IF NOT EXISTS rebalance_calendar (
  index_id TEXT NOT NULL,
  kind TEXT NOT NULL,                -- selection|regular|adhoc
  selection_date TEXT,
  weight_fix_date TEXT,
  effective_date TEXT,
  rule_version TEXT,
  status TEXT,                       -- OK|CONFIRMATION_REQUIRED
  PRIMARY KEY (index_id, kind, effective_date)
);

CREATE TABLE IF NOT EXISTS trigger_observation (
  index_id TEXT NOT NULL,
  evaluation_date TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  max_constituent TEXT,
  max_weight REAL,
  days_above INTEGER,
  required_days INTEGER,
  gate_1_status TEXT,
  gate_2_status TEXT,
  quant_condition_met INTEGER,
  provider_discretion_required INTEGER,
  official_notice_status TEXT,
  final_status TEXT,
  data_completeness TEXT,
  PRIMARY KEY (index_id, evaluation_date, rule_version)
);

CREATE TABLE IF NOT EXISTS official_notice (
  index_id TEXT NOT NULL,
  notice_date TEXT NOT NULL,
  notice_type TEXT,                  -- ANNOUNCED|APPLIED
  url TEXT,
  detail TEXT,
  PRIMARY KEY (index_id, notice_date, notice_type)
);

CREATE TABLE IF NOT EXISTS data_quality_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  logged_at_kst TEXT,
  scope TEXT,
  level TEXT,                        -- INFO|WARN|ERROR
  message TEXT
);

-- 원본 응답/다운로드 파일 보존 (해시·재현)
CREATE TABLE IF NOT EXISTS source_snapshot (
  sha256 TEXT PRIMARY KEY,
  scope TEXT,
  as_of_date TEXT,
  retrieved_at_kst TEXT,
  path TEXT,
  meta TEXT
);
"""


def connect(db_path: Path | str = DEFAULT_DB) -> sqlite3.Connection:
    p = Path(db_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(p)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(db_path: Path | str = DEFAULT_DB) -> sqlite3.Connection:
    conn = connect(db_path)
    conn.executescript(_SCHEMA)
    conn.execute("INSERT OR REPLACE INTO schema_meta(key,value) VALUES('schema_version',?)",
                 (str(SCHEMA_VERSION),))
    conn.commit()
    return conn


if __name__ == "__main__":
    c = init_db()
    n = [r[0] for r in c.execute(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
    print("초기화 완료. 테이블:", ", ".join(n))

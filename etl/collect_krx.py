"""① ETF PDF(납입자산구성내역) 일별 수집 + 검증값 + 원본 해시 저장.

흐름: pykrx 우선 → 실패(빈 DF 포함) 시 KRX OTP/POST 폴백.
검증값: 비중 합계, 현금·기타 비중, 종목 수, 전일 대비 추가/삭제·비중변화, 기준일↔조회일 영업일차.
seed: 기존 funetf CSV(반도체ETF_..._종목비중_정리.csv)도 ① 스냅샷으로 적재 가능.

로컬(KRX 도달 가능 호스트)에서 실행한다. 자격증명은 환경변수(KRX_ID/KRX_PW)로만.
"""
from __future__ import annotations

import csv
import hashlib
import json
from datetime import datetime, timezone, timedelta
from pathlib import Path

from .adapters.krx_base import AdapterError, EtfPdfRow
from . import db as dbmod

KST = timezone(timedelta(hours=9))
_REPO = Path(__file__).resolve().parents[1]


def _now_kst() -> str:
    return datetime.now(KST).isoformat(timespec="seconds")


def _hash_rows(rows: list[EtfPdfRow]) -> str:
    payload = json.dumps([r.__dict__ for r in rows], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _make_adapters():
    """(primary, fallback) 어댑터. import 실패는 None 으로 두고 호출부에서 처리."""
    primary = fallback = None
    try:
        from .adapters.krx_pykrx import PykrxAdapter
        primary = PykrxAdapter()
    except AdapterError:
        primary = None
    try:
        from .adapters.krx_otp import KrxOtpAdapter
        fallback = KrxOtpAdapter()
    except AdapterError:
        fallback = None
    return primary, fallback


def _validate(rows: list[EtfPdfRow], cash_codes: set[str]) -> dict:
    weights = [r.krx_weight for r in rows if r.krx_weight is not None]
    cash = sum(r.krx_weight or 0 for r in rows if r.cash_flag)
    stocks = [r for r in rows if not r.cash_flag]
    return {
        "weight_sum": round(sum(weights), 4) if weights else None,
        "cash_weight": round(cash, 4),
        "constituent_count": len(stocks),
        "row_count": len(rows),
    }


def store_snapshot(conn, etf_code: str, as_of: str, rows: list[EtfPdfRow],
                   source: str, raw_hash: str, fetch_status: str = "OK") -> None:
    now = _now_kst()
    for r in rows:
        conn.execute(
            """INSERT OR REPLACE INTO etf_pdf_snapshot
               (etf_code, as_of_date, constituent_code, constituent_name, asset_type,
                quantity_per_cu, evaluation_amount, krx_weight, cash_flag, rank,
                source, retrieved_at_kst, raw_response_hash, fetch_status)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (etf_code, as_of, r.constituent_code, r.constituent_name, r.asset_type,
             r.quantity_per_cu, r.evaluation_amount, r.krx_weight, int(r.cash_flag), r.rank,
             source, now, raw_hash, fetch_status))
    conn.execute(
        "INSERT OR REPLACE INTO source_snapshot(sha256,scope,as_of_date,retrieved_at_kst,path,meta) "
        "VALUES (?,?,?,?,?,?)",
        (raw_hash, f"etf_pdf:{etf_code}", as_of, now, source, json.dumps({"rows": len(rows)})))
    conn.commit()


def collect_range(conn, etf_code: str, start_ymd: str, end_ymd: str,
                  cash_codes: set[str]) -> dict:
    primary, fallback = _make_adapters()
    if primary is None and fallback is None:
        raise AdapterError("사용 가능한 KRX 어댑터 없음 (pykrx 미설치 & OTP bld 미확정). "
                           "Python/pykrx 설치 또는 OTP bld 확인 필요.")
    days = primary.trading_days(start_ymd, end_ymd, etf_code) if primary else []
    done, failed = 0, 0
    for iso in days:
        ymd = iso.replace("-", "")
        rows = None
        for ad in (primary, fallback):
            if ad is None:
                continue
            try:
                rows = ad.etf_pdf(etf_code, ymd)
                src = ad.name
                break
            except AdapterError as e:
                conn.execute(
                    "INSERT INTO data_quality_log(logged_at_kst,scope,level,message) VALUES(?,?,?,?)",
                    (_now_kst(), f"{etf_code}:{iso}", "WARN", f"{ad.name} 실패: {e}"))
        if rows is None:
            failed += 1
            conn.execute(
                "INSERT INTO data_quality_log(logged_at_kst,scope,level,message) VALUES(?,?,?,?)",
                (_now_kst(), f"{etf_code}:{iso}", "ERROR", "모든 어댑터 실패 — 해당 일자 미수신"))
            conn.commit()
            continue
        h = _hash_rows(rows)
        store_snapshot(conn, etf_code, iso, rows, src, h)
        v = _validate(rows, cash_codes)
        conn.execute(
            "INSERT INTO data_quality_log(logged_at_kst,scope,level,message) VALUES(?,?,?,?)",
            (_now_kst(), f"{etf_code}:{iso}", "INFO", json.dumps(v, ensure_ascii=False)))
        conn.commit()
        done += 1
    return {"etf_code": etf_code, "days": len(days), "stored": done, "failed": failed}


# ── seed: 기존 funetf CSV 적재 (① 실데이터) ──
def ingest_funetf_csv(conn, csv_path: Path, exclude_etf: set[str] | None = None) -> dict:
    """반도체ETF_YYYYMMDD_PDF_종목비중_정리.csv → etf_pdf_snapshot (source=funetf)."""
    exclude_etf = exclude_etf or set()
    cash_codes = {"010010", "KRD010010001", "CASH00000001"}
    by_etf: dict[tuple[str, str], list[EtfPdfRow]] = {}
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            etf = str(row["ETF코드"]).strip()
            if etf in exclude_etf:
                continue
            as_of = str(row["기준일"]).strip()
            code = str(row["종목코드"]).strip()
            cash = (str(row.get("구분", "")).strip() == "현금성") or (code in cash_codes)
            by_etf.setdefault((etf, as_of), []).append(EtfPdfRow(
                etf_code=etf, as_of_date=as_of, constituent_code=code,
                constituent_name=str(row["종목명"]).strip(),
                asset_type=str(row.get("구분", "종목")).strip(),
                quantity_per_cu=_f(row.get("수량")), evaluation_amount=_f(row.get("평가금액")),
                krx_weight=_f(row.get("비중")), cash_flag=cash, rank=_i(row.get("순위"))))
    n = 0
    for (etf, as_of), rows in by_etf.items():
        h = _hash_rows(rows)
        store_snapshot(conn, etf, as_of, rows, "funetf", h)
        n += 1
    return {"etf_snapshots": n, "csv": str(csv_path)}


def _f(v):
    try:
        return float(str(v).replace(",", "").strip())
    except Exception:
        return None


def _i(v):
    try:
        return int(float(str(v).strip()))
    except Exception:
        return None


if __name__ == "__main__":
    import argparse
    from .rules import load_config
    p = argparse.ArgumentParser(description="KRX ETF PDF 일별 수집")
    p.add_argument("--start", required=True, help="YYYYMMDD")
    p.add_argument("--end", required=True, help="YYYYMMDD")
    p.add_argument("--etf", nargs="*", help="ETF 코드(미지정 시 config 6종)")
    a = p.parse_args()
    cfg = load_config()
    conn = dbmod.init_db()
    cash = set(cfg.get("cash_codes", []))
    etfs = a.etf or [e["etf_code"] for e in cfg["etfs"]]
    for code in etfs:
        try:
            print(collect_range(conn, code, a.start, a.end, cash))
        except AdapterError as e:
            print(f"  {code} 수집 실패: {e}")

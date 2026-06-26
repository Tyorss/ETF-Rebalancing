# 반도체 ETF 리밸런싱 · 수시트리거 모니터

국내 반도체 ETF 6종의 **추종지수 비중 · 리밸런싱 방법론 · 수시(임시)변경 30% 트리거 상태**를 추적하는
배포·운영형 시스템. 데이터 평면(KRX 자동 + Bloomberg 수동) → SQLite → 트리거 엔진 → 정적 대시보드.

![대시보드 미리보기](docs/preview.png)

## 대상 (지수ID = 기본키, 코드는 문자열)
| ETF | 지수ID | 방법론 | 정기실링 | 수시실링 |
|---|---|---|---|---|
| 396500 TIGER 반도체TOP10 | `FI00.WLT.MSE` | v1.1 | 상위2 25%고정 | 재계산 |
| 0167A0 SOL AI반도체TOP2플러스 | `FI00.WLT.KSS` | v1.2 | 비TOP2 **15%** | 25% |
| 395270 HANARO Fn K-반도체 | `FI00.WLT.NHS` | v1.0 | 25% | 25% |
| 395160 KODEX AI반도체TOP2플러스 | `FI00.WLT.NMS` | v2.5 | 25% | **27%** |
| 469150 ACE AI반도체TOP3+ | `FI00.WLT.HBM` | v1.5(PR) | 상위3 25%(합75%) | 25% |
| 455850 SOL AI반도체소부장 | `FI00.WLT.SSC` | v1.3 | **20%** | 25% |

검증 근거: [verification/findings.md](verification/findings.md). 요구사항: [SPEC.md](SPEC.md) · 권위 지침: [BUILD_DIRECTIVE.md](BUILD_DIRECTIVE.md).

## 핵심 원칙 (위반 금지)
- **목데이터 금지.** 없는 값은 `null` → UI "데이터 미수신". `null ≠ 0`.
- **비중 3종 분리:** ① `etf_weight_krx`(KRX 바스켓) / ② `index_weight_current`(지수 공식·현재) / ③ `index_target_weight`(목표).
- **30% 트리거는 ②/③로만 판정** — ETF 바스켓①로 판정 금지.
- **연속일(5/3일)·2중게이트**는 일별 적재 필요, 하루 누락이면 판정 불가.
- **정량충족 ≠ 공식 시행** — 위원회 재량(KODEX·소부장)은 별도 상태.
- **신선도 강등은 엔진에서 강제** (UI 표기만으로 끝내지 않음).
- **비밀정보(KRX 자격·Bloomberg 연결)는 프론트·저장소에 두지 않음.**

## 구조
```
config/etfs.json              # ETF↔지수 마스터(확정 매핑)
methodology_rules/{지수ID}/{버전}.json   # 버전관리 규칙(effective_from)
etl/                          # Python ETL
  db.py                       #   SQLite 스키마
  adapters/                   #   KRXAdapter(인터페이스) + pykrx/OTP 구현
  collect_krx.py              #   ① KRX PDF 일별 수집(+해시·검증)
  bloomberg_ingest.py         #   ② Bloomberg 수동 CSV 적재·품질등급
  reconstruct.py              #   지수별 가중·실링 재구성
  trading_calendar.py         #   거래일/만기일/리밸 일정
  trigger_engine.py           #   수시 트리거 상태머신(순수함수)
  freshness.py                #   신선도 강등
  export_dashboard.py         #   SQLite → web/data/dashboard.json
bloomberg/                    # 수동 입력 템플릿 + 필드 명세
web/                          # 정적 대시보드(index.html, app.js, styles.css) + data/dashboard.json
tools/generate_seed.js        # (Node) 실 CSV → 시드 dashboard.json / serve.js 로컬서버
tests/                        # pytest(트리거·재구성·캘린더)
docs/                         # DATA_CONTRACT.md(JSON 계약) · RUNBOOK.md(운영)
verification/                 # Phase 0 검증(PDF·추출텍스트·해시·findings)
```

## 빠른 시작
### 대시보드 보기 (Python 불필요, Node만)
```bash
node tools/generate_backtest.js  # 1~6월 일별 ① 히스토리 → web/data/backtest.json (월별 백테스트 = 메인 화면)
node tools/generate_seed.js      # (보조) 최신 스냅샷 → web/data/dashboard.json
node tools/serve.js 8799         # http://localhost:8799
```
메인 화면은 **1~6월 월별 백테스트**다: ETF별 ① 최대종목 비중 추세선(25/30% 기준선) + 월별 수시 트리거
ON/OFF(발생/월중초과/근접/여유/정기변경월) + 30%까지 비중 여유·연속일/게이트 진행 + 월별 구성종목.
트리거는 일별 ① 바스켓 '프록시'(공식 ②비중 아님)로 룰을 적용한 분석치다.

### 전체 ETL (Python 필요)
```bash
pip install -r requirements.txt
python -m etl.db                                   # 스키마
python -m etl.collect_krx --start 20260101 --end 20260626   # ① KRX 수집(한국 호스트)
python -m etl.bloomberg_ingest bloomberg/incoming/YYYYMMDD.csv   # ② 수동 적재
python -m etl.export_dashboard                     # dashboard.json
pytest -q                                          # 엔진 테스트
```
> KRX 수집은 `data.krx.co.kr` 도달 가능한 한국 호스트(사용자 PC 등)에서 실행. 자격증명은 `KRX_ID`/`KRX_PW` 환경변수.

## 운영·배포
- 일일 수집·Bloomberg 갱신·방법론 해시 점검·장애 안전동작: [docs/RUNBOOK.md](docs/RUNBOOK.md).
- 배포: `web/` 푸시 → GitHub Pages(`.github/workflows/deploy-pages.yml`). 데이터는 수집 후 `web/data/dashboard.json` 커밋.
- 테스트 CI: `.github/workflows/tests.yml`.

## 현재 상태 / 다음 작업
- ✅ Phase 0 검증 완료, 규칙 6종, ETL·엔진·대시보드, 시드(실 2026-06-24 ①).
- ⏳ Python 설치 후 `pytest`·KRX 수집 실제 실행 검증.
- ⏳ ②(지수비중) Bloomberg 입력 → 트리거 실판정 활성화.
- ⏳ CONFIRMATION_REQUIRED: PR/TR 핀고정(CR-2), ACE 캘린더(CR-3), KSS 바스켓 reconcile(CR-1).

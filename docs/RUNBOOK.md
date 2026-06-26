# 운영 런북 (RUNBOOK)

반도체 ETF 리밸런싱·수시트리거 모니터의 **지속 운영·관리** 절차. 데이터 평면이 둘로 나뉜다(§아키텍처).

```
[자동 평면] KRX·시세  → (한국 호스트 cron) → SQLite ─┐
[수동 평면] Bloomberg → (Terminal 머신 CSV) → SQLite ─┤→ 재구성→트리거 엔진 → dashboard.json → GitHub Pages
            FnGuide 방법론/공시(주1회 해시 점검) ──────┘
```

---

## 0. 사전 준비 (1회)
1. **Python 3.10+ 설치** (현재 PC 미설치). `winget install Python.Python.3.12` 또는 python.org.
2. `pip install -r requirements.txt`
3. `python -m etl.db` → SQLite 스키마 생성 (`data/etf_monitor.sqlite`).
4. (선택) `python -m etl.rules` 로 6종 규칙 로드 점검.
5. KRX 자격증명: 환경변수 `KRX_ID` / `KRX_PW` 설정(저장소·프론트에 절대 넣지 않음).

> KRX 도달성: 사용자 PC에서 `data.krx.co.kr` 도달 확인됨(HEAD 403=서버 응답). 따라서 **수집은 사용자 PC(또는 한국 리전 VPS)** 에서 실행. GitHub/해외 러너는 KRX 도달이 불확실하므로 수집에 쓰지 않는다(배포 CI만 사용).

---

## 1. 일일 수집 (자동 평면 — 한국 호스트)
### 1-1. KRX ① 바스켓
```bash
python -m etl.collect_krx --start YYYYMMDD --end YYYYMMDD          # 6종 전체
python -m etl.collect_krx --start 20260626 --end 20260626 --etf 469150
```
- pykrx 우선 → 실패(빈 DataFrame 포함) 시 OTP/POST 폴백.
- **pykrx 주의:** 날짜 명시 전달(생략 금지), 당일→직전영업일, 빈 DataFrame은 0건이 아니라 오류로 기록. 2026년 로그인 변경 이슈 시 pykrx 최신화 또는 OTP 어댑터(`etl/adapters/krx_otp.py` 의 `_BLD_ETF_PDF` 확정 후) 사용.
- 검증값(비중합·현금·종목수·전일대비·기준일↔조회일 영업일차)은 `data_quality_log` 에 적재.

### 1-2. Windows 작업 스케줄러 예 (사용자 PC)
- 트리거: 매 영업일 18:30 KST (KRX PDF는 T-1 종가 확정분).
- 동작: `python -m etl.collect_krx --start <오늘> --end <오늘>` → `python -m etl.export_dashboard` → `git add web/data/dashboard.json && git commit -m "data: YYYY-MM-DD" && git push`.
- 실패 알림: 스케줄러 작업에 "실패 시 메일/알림" 액션 연결, 또는 `data_quality_log` 의 ERROR 행을 점검.

---

## 2. Bloomberg 갱신 (수동 평면 — Terminal 머신)
**자동화 불가**(blpapi는 Terminal 전용). 사람이 CSV 생성 → 검증 업로드 → 적재.
1. Terminal 머신에서 `bloomberg/template.csv` 스키마대로 종목 단위 CSV 작성(필드는 `bloomberg/README.md`). **IIF·FF·주식수·종가 분리 입력**(M=Σ IIF·FF·S·P).
2. `python -m etl.bloomberg_ingest <csv경로>` → `security_market_snapshot` + `index_constituent_snapshot(② current)` 적재, 품질등급 자동 부여.
3. `python -m etl.export_dashboard` 로 dashboard.json 재생성.

> **신선도 강등(자동):** ② 입력이 `freshness_thresholds_days.bloomberg_index`(기본 3영업일) 초과로 오래되면 엔진이 트리거를 자동 `UNDETERMINED` 로 강등한다(UI 표기만으로 끝나지 않음). FF는 FnGuide 5월말·11월말 공시 기준 + 5% 버퍼룰 → Bloomberg 현재 FF와 다를 수 있어 품질이 `RECONSTRUCTED`/`PROXY` 로 표시될 수 있다.

---

## 3. 방법론 버전 모니터링 (주 1회)
1. `verification/methodology_pdfs/` 의 6개 PDF를 동일 URL에서 재다운로드.
2. SHA-256 비교:
   ```bash
   sha256sum verification/methodology_pdfs/*.pdf | diff - verification/pdf_hashes.txt
   ```
3. **변경 감지 시:** (a) 트리거 계산 일시중지(해당 지수만), (b) 새 PDF 파싱·규칙 JSON 재작성(`methodology_rules/{index_id}/{새버전}.json`, `effective_from` 설정), (c) `pytest` 통과 확인, (d) `pdf_hashes.txt` 갱신.
4. fnindex 상세페이지(`fnindex.co.kr/overview/detail/{C|I}/{지수ID}`)의 방법론 링크·기준일도 함께 확인.

> ⚠️ ACE는 ETF 개명(2026-02-25) 이력만 있고 지수(FI00.WLT.HBM)는 동일. KODEX는 2026-05-13 개편 분기점 — 과거 재구성은 현재 범위 외(사용자 결정: KODEX 전진추적만).

---

## 4. 정적 사이트 배포 (CI — GitHub Pages)
- `web/` + `web/data/dashboard.json` 이 푸시되면 `.github/workflows/deploy-pages.yml` 가 GitHub Pages 로 배포.
- 데이터 갱신 흐름: 수집/적재 → `export_dashboard`(또는 Python 미가용 시 `node tools/generate_seed.js`) → `web/data/dashboard.json` 커밋·푸시 → Pages 자동 갱신.
- 프론트는 published JSON만 읽고 **비밀정보 없음**.
- 로컬 미리보기: `node tools/serve.js 8799` → http://localhost:8799

---

## 5. 장애 시 안전동작 (Fail-safe)
| 상황 | 동작 |
|---|---|
| KRX 수집 실패 | 해당 일자 ① 미적재 → UI "데이터 미수신"(직전 영업일 ①은 지연일수 표기). 가짜값 금지. |
| ② 미입력/노후 | 트리거 자동 `UNDETERMINED`. ETF 바스켓①로 대체 판정 금지. |
| 연속일 윈도 중 하루 누락 | `UNDETERMINED`(연속조건 판정 불가). |
| 방법론 PDF 변경 | 해당 지수 트리거 일시중지 + 규칙 재검토. |
| 캘린더 미확정(ACE) | `calendar_status=CONFIRMATION_REQUIRED` 유지, UI 경고 표시. |

**운영 점검 체크리스트(매일):**
- [ ] `data_quality_log` 에 ERROR 없는가 (`SELECT * FROM data_quality_log WHERE level='ERROR' ORDER BY id DESC LIMIT 20`)
- [ ] dashboard.json `generated_at` 이 오늘인가
- [ ] 6종 ① `krx_as_of_date` 지연 ≤ 임계(4영업일)
- [ ] CONFIRMATION_REQUIRED 항목(아래) 진행상태

---

## 6. 미해결(CONFIRMATION_REQUIRED) 추적
`verification/findings.md` §6 참조. 운영하며 해소:
- **CR-1** 0167A0(KSS) 바스켓 4종목 15–27% 밴드 ↔ 방법론 정합성 → ② 입력 후 reconcile.
- **CR-2** 6종 PR/TR 시리즈 운용사 상품설명서 최종 핀고정.
- **CR-3** ACE 선정↔적용 분기 매칭 운용사/FnGuide 1회 확인.
- **CR-4** (해소됨) KODEX 구방법론 — 과거 백필 제외로 불필요.
- KRX OTP `_BLD_ETF_PDF` 식별자 확정(폴백 사용 시).

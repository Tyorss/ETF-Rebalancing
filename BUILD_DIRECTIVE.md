# BUILD_DIRECTIVE.md — 반도체 ETF 리밸런싱/수시트리거 모니터링 시스템 (권위 있는 빌드 지침)

> 이 문서는 `SPEC.md`(요구사항 원본) 위에서 **검증된 정정사항·하드제약·배포·운영**을 우선 적용한다.
> **`SPEC.md`와 충돌 시 이 문서가 이긴다.**

---

## 0. 목표

국내 반도체 ETF 6종의 **추종지수 비중·리밸런싱 방법론·수시(임시)변경 트리거 상태**를 추적하는 시스템.
단발 스크립트가 아니라 **배포해서 지속 운영·관리**하는 것을 전제(데이터 평면 자동화 + 정적 대시보드 + 운영 런북).

| ETF (종목코드, 문자열) | 운용사 | 추종지수 코드 | 검증상태 |
|---|---|---|---|
| `396500` TIGER 반도체TOP10 | 미래에셋 | `FI00.WLT.MSE` | 재검증 필요 |
| `0167A0` SOL AI반도체TOP2플러스 | 신한 | `FI00.WLT.KSS` | **확정** |
| `395270` HANARO Fn K-반도체 | NH아문디 | `FI00.WLT.NHS` | **확정** |
| `395160` KODEX AI반도체TOP2플러스 | 삼성 | `FI00.WLT.NMS` | **확정** |
| `469150` ACE AI반도체TOP3+ | 한국투자 | **코드 미상** (HBM은 추정·미검증) | 코드 미확정 |
| `455850` SOL AI반도체소부장 | 신한 | `FI00.WLT.SSC` | 재검증 필요 |

⚠️ KODEX와 SOL은 ETF 이름이 거의 같지만(`AI반도체TOP2플러스`) **완전히 다른 지수**. 지수명 문자열 매핑 금지, 지수ID로만 식별.
⚠️ **ACE 코드 경고:** `FI00.WLT.HBM`은 출처 없는 추정이며 유사 코드 `FI00.WLT.HBI`는 "K-방위산업 지수"(무관). **HBM을 정답으로 쓰지 마라.** ACE 코드는 Phase 0에서 fnindex + 구성종목 대조로 확정.
✅ **지수 정체성 확정 원칙:** 이름이 아니라 **코드 + 구성종목 일치**로 확정(§0.4).

---

## 1. 절대 제약 (HARD CONSTRAINTS — 위반 금지)

1. **목데이터/플레이스홀더 숫자 절대 금지.** 데이터 없으면 `null`, UI는 "데이터 미수신". `null ≠ 0`. 차트에서 누락을 0% 막대로 그리지 마라.
2. **모든 코드(ETF/종목/지수)는 문자열.** `0167A0`처럼 선행 0·알파벳 → 숫자 변환 금지.
3. **지수 식별은 지수ID(`FI00.WLT.*`)가 기본키.** 지수명 매핑·조인 금지. 정체성은 구성종목 대조로 확정.
4. **30% 수시 트리거 판정은 지수비중(②/③)으로만.** ETF KRX 바스켓 비중(①)으로 트리거 판정 금지.
5. **비중 3종 별도 필드·별도 라벨:** ① `etf_weight_krx` / ② `index_weight_current` / ③ `index_target_weight`. 한 열에 섞지 마라.
6. **실링은 지수별 상이(15/20/25/27%).** 단일 25% 가정 금지.
7. **정량조건 충족 ≠ 공식 시행.** 위원회 재량(KODEX 수시, 소부장)은 별도 상태.
8. **연속일 트리거(5일/3일)는 단일 스냅샷으로 판정 불가.** 일별 적재 필요, 하루 누락이면 "연속조건 판정 불가".
9. **신선도 강등은 엔진에서 강제.** 소스 기준일이 임계 초과로 오래되면 자동 `STALE`/`UNDETERMINED`. UI 표시만으로 끝내지 마라.
10. **비밀정보(자격증명·Bloomberg 연결정보)는 프론트엔드·저장소에 넣지 마라.**
11. **불확실하면 추정으로 채우지 말고** `CONFIRMATION_REQUIRED` 플래그를 남기고 질문/기록.

---

## 2. Phase 0 — 검증 (코드 작성 전 필수 게이트)

결과를 `verification/findings.md`에 기록.

- **0.1** 방법론 PDF 6종 다운로드 → 파싱 → 규칙 추출. `SPEC.md` 표를 가설로 PDF 원문 대조, 불일치 전부 기록. `file.fnguide.com`은 robots로 원격 페치 차단 가능 → 로컬 직접 다운로드.
- **0.2** 지수코드 6개 fnindex 확인. 상세페이지 `https://www.fnindex.co.kr/overview/detail/{타입}/{INDEX_ID}`. 확정: NMS=TOP2+(KODEX)·KSS=TOP2플러스(SOL)·NHS=K-반도체(HANARO). 남은 확인: MSE(TIGER), SSC(소부장), ACE(미상).
- **0.3** ACE 확정(최우선). 포커스=TOP3+ 동일 지수로 본다. 남은 것은 ⓐ 정확한 코드(HBM 금지) ⓑ 방법론 현행버전. 한국투자신탁운용 지수 목록(fnindex)에서 코드 집고 0.4 대조로 확정. 미해결 시 `CONFIRMATION_REQUIRED`.
- **0.4** 구성종목 대조 — 지수 정체성의 결정적 검증(전 6종). KRX 바스켓(①) vs 후보 지수코드 공시 구성종목·비중 대조. 일치하면 이름 무관 그 코드가 추종지수. ACE 상위3=SK하이닉스·삼성전자·한미반도체 각 ~25%면 그 지수가 ACE 지수.
- **0.5** 추종 변형 핀고정(Price/TR × Ceiling/Non-Ceiling). 각 ETF 정확 변형을 지수ID와 함께 명시.
- **0.6** KODEX 2026-05-13 개편 분기점. 이전=구방법론(FnGuide AI반도체 지수), 이후=v2.5(TOP2+). 룰 `effective_from` 반영.
- **0.7** 런타임 KRX 도달 테스트. 현재 실행 환경에서 `data.krx.co.kr` 접근 가능 여부 실제 확인·기록. 배포 수집 호스트 선정 좌우.

### 그대로 사용할 검증 완료 사실 (재도출 금지)
- 지수코드(확정): `FI00.WLT.NMS`=AI반도체 TOP2+(KODEX) · `FI00.WLT.KSS`=AI반도체TOP2플러스(SOL) · `FI00.WLT.NHS`=K-반도체(HANARO).
- KODEX: v2.5(20260406), 개편 반영 2026-05-13. TOP2=삼성전자 25%+SK하이닉스 25%(합 50%), 최대 15종목, 유니버스 시총 1조원↑.
- TOP3+(ACE) 가중 = 상위 3종목 각 25%(합 ~75%) + 나머지 17종목이 잔여 25% 동일가중. (ACE 실보유 SK하이닉스 27.85%·삼성전자 25.59%·한미반도체 20.65%로 확증)
- 실링 초과 보유는 오류가 아니라 리밸 후 가격 드리프트. 실링은 정기변경 *시점* 제약.
- ACE 코드 `FI00.WLT.HBM`은 미검증 추정 → 사용 금지. (유사 `HBI`=K-방위산업, 무관)

**Phase 0 산출물:** `verification/findings.md` + 확정 매핑표 + `CONFIRMATION_REQUIRED` 목록.

---

## 3. 아키텍처 (배포 전제)

데이터 평면을 둘로 분리(핵심 설계).
- **자동 평면 (KRX·시세):** KRX 도달 가능한 스케줄러에서 일 1회 수집 → DB. 호스트: 한국 리전 VPS(권장) 또는 사용자 PC cron/작업스케줄러. 해외 러너는 0.7에서 KRX 도달 확인 시에만.
- **수동 평면 (Bloomberg):** Terminal 머신에서 사람이 생성한 CSV 검증·적재. 자동화 불가 전제(blpapi는 Terminal 머신 전용).

```
KRX PDF/시세  ─┐
Bloomberg CSV ─┤→  Python ETL·검증  →  일별 원본 스냅샷(+해시) + 계산 테이블  →  트리거 엔진  →  dashboard.json(published)  →  단일 정적 HTML UI
FnGuide 방법론/공시 ─┘
```

- 저장소: 개발은 SQLite를 원천 진실로(6 ETF × 일별). 거기서 `dashboard.json` export. 프론트는 published JSON만 읽고 비밀 없음. 정적 배포(GitHub Pages/Vercel/Netlify/S3).
- 신선도 강등: Bloomberg 입력 N일 경과 시 트리거 정식 판정 자동 `STALE/UNDETERMINED`(엔진 레벨).

---

## 4. 기술 스택

- Python 3.x ETL. KRX 수집은 `KRXAdapter` 인터페이스로 추상화하고 두 구현(pykrx, KRX OTP/POST 다운로드).
- DB: SQLite. 테이블 = `SPEC.md` 12장. 마이그레이션 관리.
- 트리거 엔진: 순수함수 Python 모듈 + `pytest` 단위테스트(엣지케이스 포함).
- 규칙: `methodology_rules/{index_id}/{version}.json`, `effective_from` 포함, git 버전관리.
- 프론트: 단일 정적(바닐라 JS 또는 경량). 차트 라이브러리 자유. 브라우저 스토리지 의존 금지(published JSON만).
- 스케줄/CI: 수집 잡(한국 호스트 cron) + 정적 배포 CI.

---

## 5. 구현 순서

각 단계 끝에 테스트 통과 + 커밋 + 미해결 요약. 미검증 사실로 진행 금지.

- **P0 검증** — §2.
- **P1 KRX 일별 수집.** ETF 6종 PDF 수집 + 원본 스냅샷(+해시). 검증값: 비중 합계, 현금·기타, 종목 수, 전일 대비 추가/삭제·비중변화, `krx_as_of_date`와 조회일 영업일차. 로컬 실제 실행해 6종 확인. pykrx 주의(날짜 명시, 당일→직전영업일, 빈 DF는 오류, 실패 시 OTP/POST 폴백).
- **P2 방법론 → 버전관리 JSON 규칙.** 각 지수: 종목수, 가중방식, 실링, 선정월, 리밸월/적용일, 비중확정 기준일(D/D-1/D+2 상이), 수시 트리거(임계·관찰창·연속일·게이트·수시실링).
- **P3 Bloomberg 수동 업로드.** 스키마=`SPEC.md` 6장(IIF·FF·주식수·종가 분리, M=ΣIIF·FF·S·P). 품질등급 `OFFICIAL/RECONSTRUCTED/PROXY/MISSING`. FF 버퍼룰 반영.
- **P4 비중 품질등급 + 지수별 재계산.** 가중·실링 알고리즘 지수별 각각 구현. 공시 비중 앵커로 종가 드리프트, Bloomberg 재구성은 차기 리밸 시뮬레이션 전용. 키워드/TF-IDF 점수는 재현 불가 → 후보 추리기까지만. 재구성 비중을 ETF 실보유와 대조 회귀검증.
- **P5 리밸 캘린더 + 트리거 상태머신.** 상태값 7종 + `UNDETERMINED`. K-반도체 2중 게이트, 연속일 카운트, 위원회 재량 분리, 신선도 강등. KODEX/소부장 정량충족을 곧바로 `ANNOUNCED`로 바꾸지 마라.
- **P6 공식 대조 + 4날짜 분리.** `retrieved_at`/`krx_as_of_date`/`price_reference_date`/`effective_date`. "전일 종가" 고정 문구 금지. 지수 공시 vs ETF 바스켓 상시 대조.
- **P7 정적 대시보드.** §6.
- **P8 배포 + 운영 런북.** §7.

---

## 6. 대시보드 UI 명세 (`SPEC.md` 10장 + 정정)

- 상단 비교 스트립(6종): 최대 편입종목·비중 / 25% 초과 종목 수 / 30%까지 거리 / 다음 정기 이벤트 / 데이터 기준일·신선도.
- 카드 좌측: KRX PDF 가로 막대(X축 0~35% 통일, 내림차순, 현금·기타 별도, 전일대비 증감).
  - 기준선: 회색 점선 25% / 주황 점선 30% / 파란선 지수별 정기 실링·고정비중(소부장 20%, TOP2플러스 비TOP2 15%, 나머지 25%) / 붉은선 수시 후 실링(대부분 25%, KODEX 27%).
  - 토글: `KRX 바스켓(①)` / `현재 지수비중(②)` / `직전 리밸 목표(③)` / `다음 예상비중`(입력 완전 시만, 아니면 "산출 불가").
- 카드 우측: `선정일 → 비중확정일 → 적용일` 3단 타임라인 + 수시 트리거 카드. 데이터 없으면 "데이터 미수신 / 판정 불가".
- 증거·출처 패널(펼침): KRX 기준일·조회시각 / Bloomberg 입력일·필드명·입력자 / 방법론 버전·파일 해시 / 사용 종가 기준일 / 계산식 버전 / 이전데이터 대체 여부 / 공식 공지 확인 여부.
- 시나리오값(30%까지 거리, `r = T(1-w)/(w(1-T))`, 연속일수 `2/5`)은 "내부 분석치 · 공식 판정 아님" 라벨.

---

## 7. 배포 & 운영 런북 (`docs/RUNBOOK.md`)

- 수집 호스트 선정(0.7 결과 기반) + cron + 실패 알림.
- Bloomberg CSV 갱신 절차: Terminal 생성 → 검증 업로드 → 적재. 입력 N일 경과 시 트리거 자동 강등 명시.
- 방법론 버전 모니터링: 주 1회 PDF 해시 비교, 변경 시 트리거 계산 일시중지 + 규칙 JSON 재검토.
- 정적 사이트 CI 배포 + published JSON 갱신 흐름.
- 장애 시 안전동작: 막히면 가짜값이 아니라 `판정 불가`로 강등. 운영 점검 체크리스트.

---

## 8. 데이터 없음 / 이전월 대체 규칙 (`SPEC.md` 9장)

이전월 대체 가능: ETF KRX PDF(직전 영업일, 지연일수 표기), FF·재무(마지막 공표월, PROXY), 정기 목표비중(직전 리밸 기준).
이전월 대체 불가 → 판정 불가: 트리거 평가일 비중, 5일·3일 연속조건 중 하루 누락, K-반도체 게이트 데이터, 공식 위원회 결정. `0`(실제 0%)과 `null`(데이터 없음) 구분.

---

## 9. 작업 방식

- Phase별 진행, 각 Phase 시작 시 계획·끝에 결과/미해결 요약.
- 불확실은 추정하지 말고 `CONFIRMATION_REQUIRED`로 남기고 질문.
- `README.md`에 구조·실행법·운영법 정리, `SPEC.md`를 요구사항 원본으로 참조.
- **먼저 Phase 0만 수행하고 결과 보고 → 확인 후 Phase 1 진행.**

---

## 부록 A — 방법론 PDF URL
- 반도체 TOP10 v1.1: `https://file.fnguide.com/fnindex/files/FnGuide_Semiconductor%20TOP10_Index_Methodology_Book_MR_%2820210601%29_v1.1.pdf`
- AI반도체 TOP2 플러스(SOL) v1.2: `https://file.fnguide.com/fnindex/files/FnGuide%20AI%20Semiconductor%20TOP2%20Plus%20Index_Methodology_Book_%2820260102%29_v1.2.pdf`
- K-반도체 v1.0: `https://file.fnguide.com/fnindex/files/FnGuide_K-Semiconductor_Index_Methodology_Book_NHA_%2820210225%29_v1.0.pdf`
- AI반도체 TOP2+(KODEX) v2.5: `https://file.fnguide.com/fnindex/files/FnGuide_AI_Semiconductor_TOP2_Index_Methodology_Book_%2820260406%29_v2.5.pdf`
- AI반도체 TOP3+(ACE) v1.5: `https://file.fnguide.com/fnindex/files/FnGuide_AI_Semiconductor_TOP3_Plus_Price_Return_Index_Methodology_Book_%2820230920%29_v1.5.pdf` *(버전 현행성은 0.3에서 확인)*
- AI반도체 소부장(SOL) v1.3: `https://file.fnguide.com/fnindex/files/FnGuide_AI_Semiconductor_Material_%26_Equipment_Index_Methodology_Book_%EC%8B%A0%ED%95%9C%EC%9E%90%EC%82%B0%EC%9A%B4%EC%9A%A9_%2820240213%29_v1.3.pdf`

## 부록 B — fnindex 검증 페이지
- 지수 상세: `https://www.fnindex.co.kr/overview/detail/{타입}/{INDEX_ID}` (예: `.../C/FI00.WLT.NMS`). 타입 세그먼트(C/I 등)는 지수별로 다를 수 있으니 검색으로 확인.
- KRX ETF PDF: pykrx `get_etf_portfolio_deposit_file(etf_code, date)` 또는 KRX Data Marketplace 다운로드.

## 부록 C — 재검증 필수 (추정값 사용 금지)
- ACE 지수코드(HBM 신뢰 금지) + 방법론 현행버전 → fnindex + 구성종목 대조(0.4).
- `FI00.WLT.MSE`(TIGER) · `FI00.WLT.SSC`(소부장) 코드 fnindex 재확인.
- 각 지수 추종 변형(Price/TR, Ceiling/Non-Ceiling) 핀고정.

# Bloomberg 수동 입력 — 필드 명세

Bloomberg는 자동화 불가(blpapi는 Terminal 머신 전용)이므로 **사람이 CSV를 생성**해 적재한다.
`template.csv` 헤더에 맞춰 **종목 단위 행**으로 채운다. 최종 유동시총 한 숫자만 넣지 말고,
재현 가능하도록 **원천 항목(IIF·FF·주식수·종가)을 분리** 저장한다.

> 비교시가총액 산식:  **M_t = Σ ( IIF_i × FF_i × S_i,t × P_i,t )**
> (IIF=지수포함가중치 통상 1, FF=FnGuide 유동주식비율, S=상장주식수, P=종가)

## 컬럼
| 컬럼 | 의미 | Bloomberg 필드(참고) | 필수 |
|---|---|---|---|
| `as_of_date` | 기준일 YYYY-MM-DD | — | ✅ |
| `index_id` | FI00.WLT.* (기본키) | — | ✅ |
| `krx_code` | 종목코드(문자열) | — | ✅ |
| `bbg_security_id` | Bloomberg 식별자 | — | |
| `security_name` | 종목명 | `NAME` | |
| `close_price` | 종가 P | `PX_LAST` | ✅ |
| `shares_outstanding` | 상장주식수 S | `EQY_SH_OUT` | ✅ |
| `free_float_pct` | 유동주식비율 FF | (FLDS에서 확정) | ✅ |
| `float_shares` | 유동주식수 | (계약별 상이) | |
| `float_market_cap` | 유동시총 = FF×S×P | — | △ |
| `simple_market_cap` | 단순시총 | `CUR_MKT_CAP` | △ |
| `iif` | 지수포함가중치 | 통상 1 | |
| `subindustry_fics` | FICS 소분류 코드 | (예: 45.30.10) | △ HBM TOP3용 |
| `financial_score` | ACE 재무스코어(있으면) | — | △ HBM |
| `currency` | 통화 | `CRNCY` | |
| `corporate_action_flag` | 기업행사 여부 | — | |
| `source_field_mnemonic` | 사용 필드명 기록 | — | ✅ |
| `bloomberg_retrieved_at` | 입력 시각 | — | ✅ |
| `entered_by` / `approved_by` | 입력자/승인자 | — | ✅ |
| `notes` | 비고 | — | |

`float_market_cap` 또는 (`free_float_pct`+`shares_outstanding`+`close_price`) 중 하나는 있어야 ② 재구성 가능.
`simple_market_cap` 은 TOP-N 순위 산정(상위2/상위3)에 필요.

## ⚠️ FnGuide FF 버퍼룰 (Bloomberg FF와 다를 수 있음)
FnGuide 유동주식비율은 **5월말·11월말 공시 기준**으로 정기변경일에 반영하며,
**직전 적용값 대비 5% 초과 변동 시에만** 변경한다(버퍼룰). 따라서 Bloomberg의 *현재* FF를
그대로 쓰면 공식 지수와 어긋날 수 있다 → 그 경우 품질등급은 `RECONSTRUCTED`(검증필요) 또는 `PROXY`.

## 지수별 추가 입력 / 재현 불가 항목
| 지수 | 추가 데이터 | 재현 불가(후보 추리기까지만) |
|---|---|---|
| MSE 반도체TOP10 | 최근 1개월 일별 단순시총 | FICS 분류 빈티지, 위원회 |
| NHS K-반도체 | 유동시총, 60일 평균 거래대금, 2년 순이익 | 상장협 반도체 매출비중, 버퍼 |
| HBM TOP3+ | 3개월 평균 시총·거래대금, subindustry | 상장협 매출키워드, 공식 재무스코어 |
| NMS TOP2+ | 유동시총·공식비중 또는 IIF·FF | 리포트·공시 TF-IDF 키워드 |
| SSC 소부장 | 유동시총, 시총, 거래대금 | 1년치 리포트·공시 키워드, 소자업체 명단 |
| KSS TOP2플러스 | 4분기 매출, 6개월전·현재가, 시총 | 테마 키워드 스코어, 모멘텀 유니버스 |

## 품질등급 (적재 시 자동 부여)
- `OFFICIAL` : FnGuide/Bloomberg 공식 지수 구성비중 직접 입력 → 트리거 판정 가능
- `RECONSTRUCTED` : IIF·FF·주식수·종가로 재산출(가중·실링 적용) → 판정 가능(검증 필요)
- `PROXY` : 유동시총 단일값만으로 추정 → **공식 판정 불가**
- `MISSING` : 필수 항목 미확보 → 판정 불가

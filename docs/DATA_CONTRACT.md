# dashboard.json 데이터 계약 (Data Contract)

프론트엔드(`web/`)와 Python ETL(`etl/export_dashboard.py`) 사이의 **유일한 인터페이스**.
프론트는 이 JSON만 읽고, 비밀정보·자격증명·DB에 직접 접근하지 않는다. 시드(수동 생성)와 ETL(자동 생성)이 **동일 스키마**를 만든다.

## 최상위 구조
```jsonc
{
  "schema_version": "1.0",
  "generated_at": "2026-06-26T14:30:00+09:00",   // 화면 조회/생성 시각 (retrieved_at)
  "generator": "seed" | "etl",                    // 데이터 출처(시드 vs 파이프라인)
  "disclaimer_ko": "…고지문…",
  "freshness_thresholds_days": { "krx_basket": 4, "bloomberg_index": 3, "methodology_check": 8 },
  "etfs": [ Etf, … ]                              // 6종
}
```

## Etf 객체
```jsonc
{
  "etf_code": "469150",                 // STRING (절대 숫자 변환 금지)
  "etf_name": "ACE AI반도체TOP3+",
  "issuer": "한국투자신탁운용",
  "index_id": "FI00.WLT.HBM",           // PRIMARY KEY
  "index_name_ko": "FnGuide AI 반도체 TOP3+ 지수",
  "methodology_version": "v1.5",
  "mapping_status": "CONFIRMED",

  // ── 네 날짜 (§8 SPEC) — 항상 분리 ──
  "dates": {
    "retrieved_at": "2026-06-26T14:30:00+09:00",
    "krx_as_of_date": "2026-06-24",      // KRX PDF 기준일 (null 가능)
    "price_reference_date": "2026-06-23",// 평가가격 실제 사용일 (확인된 경우만; 아니면 null)
    "effective_date": null               // 다음 리밸 적용 예정일
  },

  // ── 비중 3종 분리 (§1 hard rule) ──
  // 각 항목: {code, name, asset_type, weight, rank} ; weight 는 % (실수). null=데이터없음, 0=실제0
  "weights": {
    "etf_weight_krx": {                  // ① KRX PDF 바스켓
      "as_of": "2026-06-24",
      "source": "KRX|funetf",
      "constituents": [ {"code":"000660","name":"SK하이닉스","asset_type":"종목","weight":30.40,"rank":1,"chg_day":7.26}, … ],
      "cash": {"weight": -2.09, "amount": -77410870},
      "sum_check": 100.0,
      "count": 20,
      "freshness": "FRESH|STALE",
      "lag_business_days": 0
    },
    "index_weight_current": {            // ② 공식/재구성 현재 지수비중 (트리거 판정 기준)
      "as_of": null,
      "quality": "OFFICIAL|RECONSTRUCTED|PROXY|MISSING",
      "constituents": null,             // MISSING 이면 null (0으로 채우지 말 것)
      "max_constituent": null,
      "max_weight": null,
      "freshness": "MISSING"
    },
    "index_target_weight": {            // ③ 직전 리밸 목표비중
      "as_of": null,
      "quality": "OFFICIAL|RECONSTRUCTED|MISSING",
      "constituents": null
    }
  },

  // ── 방법론 상수(우측 패널·기준선) ──
  "methodology": {
    "count": {"target": 20, "min": 20, "max": 20},
    "weighting_summary": "45.30.10 상위3 각 25%(합 75%) + 나머지17 잔여 25% 동일가중",
    "ceilings": {"regular": 25, "adhoc": 25, "top2_fixed": null, "non_top2": null},  // % ; null=해당없음
    "return_type": "PR",
    "reproducible_selection": false
  },

  // ── 리밸 캘린더 (3단 타임라인) ──
  "calendar": {
    "status": "OK|CONFIRMATION_REQUIRED",
    "selection": {"label": "분기말 마지막 영업일", "next_date": "2026-09-30"},
    "weight_fix": {"label": "만기일 D 종가", "next_date": null},
    "effective": {"label": "만기 D+2", "next_date": null},
    "note": "…"
  },

  // ── 수시(임시) 트리거 상태 ──
  "trigger": {
    "weight_basis": "index_weight",          // 하드룰: ETF 바스켓① 아님
    "threshold_pct": 30,
    "observation_label": "월말 5영업일 연속(D-4~D)",
    "required_days": 5,
    "days_above": null,                       // null = 데이터 미수신
    "gates": [ {"id":"g1","label":"…","status":"NOT_MET|MET|UNKNOWN"} ],
    "committee_discretion": false,
    "official_notice_status": "NONE|ANNOUNCED",
    "final_status": "NOT_MET|WATCH|QUANT_CONDITION_MET|AWAITING_PROVIDER_CONFIRMATION|ANNOUNCED|APPLIED|UNDETERMINED",
    "data_completeness": "COMPLETE|PARTIAL|MISSING",
    "reason_ko": "②(지수비중) 데이터 미수신 → 판정 불가"
  },

  // ── 시나리오(내부 분석치 — 공식 판정 아님) ──
  "scenario": {
    "is_analytical_only": true,
    "max_basket_weight_krx": 30.40,           // ① 기준 참고 게이지용
    "distance_to_30_from_basket_pct": null,   // ②가 없으면 null
    "price_multiple_to_hit_30": null,          // r = T(1-w)/(w(1-T)) ; ②있을 때만
    "label_ko": "내부 분석치 · 공식 트리거 판정 아님"
  },

  // ── 증거·출처 패널 ──
  "provenance": {
    "krx_as_of_date": "2026-06-24",
    "krx_retrieved_at": "2026-06-26T14:30:00+09:00",
    "bloomberg_input_date": null,
    "bloomberg_fields": null,
    "bloomberg_entered_by": null,
    "methodology_pdf": "ai_semi_top3plus_ace_v1.5.pdf",
    "methodology_sha256": "466c30…",
    "price_reference_date": "2026-06-23",
    "calc_version": "1.0",
    "prior_month_substitution": false,
    "official_notice_checked": false
  }
}
```

## 상태·널 규칙 (불변)
- `null` = 데이터 없음 → UI "데이터 미수신". `0` = 실제 0%. **차트에서 null을 0% 막대로 그리지 말 것.**
- ②(`index_weight_current`)가 `MISSING`이면 `trigger.final_status` 는 반드시 `UNDETERMINED`.
- 연속일 트리거에서 히스토리 하루라도 누락 → `data_completeness=PARTIAL`, `final_status=UNDETERMINED`("연속조건 판정 불가").
- 신선도: `krx_as_of_date` 가 임계 초과로 오래되면 `etf_weight_krx.freshness=STALE`; ② 입력이 임계 초과면 트리거 자동 `UNDETERMINED`(엔진 강제).
- 트리거 판정은 ②/③로만. ①(`etf_weight_krx`)로 판정 금지.
- `committee_discretion=true`(KODEX 수시·소부장)면 정량충족이어도 `final_status` 를 `ANNOUNCED`로 올리지 말 것 → `AWAITING_PROVIDER_CONFIRMATION` 까지만.

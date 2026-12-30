# MCP Tool Catalog

Tools are registered per user: a tool appears only if the user's roles grant its permission and an administrator has not disabled it (console → MCP 도구 카탈로그).

App-only tools are hidden from the model. The views call them when a person presses the button or opens the link. ADR-0031 records which tools were merged, and into what.

A connection can narrow this list further through its URL: fewer work areas, read-only, or a compact form for small context windows. See [Connection profiles](#connection-profiles).

| Tool                             | Title                      | Permission                                                        | Kind                                                 | View          |
| -------------------------------- | -------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------- | ------------- |
| `srm_whoami`                     | 내 정보 및 권한            | masterdata:read                                                   | read                                                 | —             |
| `srm_preferences_set`            | 언어 설정 변경             | masterdata:read                                                   | write (own account)                                  | —             |
| `form_open`                      | 입력 화면 열기             | masterdata:read (+ the target tool's permission)                  | read                                                 | forms         |
| `supplier_search`                | 협력사 검색                | supplier:read                                                     | read                                                 | suppliers     |
| `supplier_get`                   | 협력사 상세                | supplier:read                                                     | read                                                 | suppliers     |
| `supplier_create`                | 협력사 등록                | supplier:write                                                    | write (stops on duplicates)                          | suppliers     |
| `supplier_update`                | 협력사 정보 수정           | supplier:write                                                    | write                                                | suppliers     |
| `supplier_change_status`         | 협력사 상태 변경           | supplier:write (+ supplier:approve for approval transitions)      | write, app-only                                      | suppliers     |
| `item_search`                    | 품목 검색                  | masterdata:read                                                   | read                                                 | items         |
| `item_get`                       | 품목 보기                  | masterdata:read                                                   | read                                                 | items         |
| `item_create`                    | 품목 등록                  | masterdata:write                                                  | write (stops on duplicates)                          | items         |
| `masterdata_reference`           | 기준정보 코드 조회         | masterdata:read                                                   | read (`query` filters the categories)                | —             |
| `bom_list`                       | BOM 목록                   | bom:read                                                          | read                                                 | bom           |
| `bom_get`                        | BOM 조회                   | bom:read                                                          | read                                                 | bom           |
| `bom_explode`                    | BOM 정전개                 | bom:read                                                          | read (`sourcing`: AVL coverage, + supplier:read)     | bom           |
| `bom_where_used`                 | BOM 역전개 (사용처)        | bom:read                                                          | read                                                 | bom           |
| `bom_compare`                    | BOM 리비전 비교            | bom:read                                                          | read                                                 | bom           |
| `bom_create`                     | BOM 작성                   | bom:write                                                         | write                                                | bom           |
| `bom_edit_lines`                 | BOM 라인 수정 (작성중만)   | bom:write                                                         | write                                                | bom           |
| `bom_revise`                     | BOM 새 리비전              | bom:write                                                         | write                                                | bom           |
| `bom_release`                    | BOM 확정                   | bom:write                                                         | write, app-only                                      | bom           |
| `bom_discard_draft`              | 작성중 BOM 삭제            | bom:write                                                         | write, app-only                                      | bom           |
| `avl_list`                       | AVL(승인 협력사) 조회      | supplier:read                                                     | read                                                 | avl           |
| `avl_upsert`                     | AVL 등록/수정              | supplier:write                                                    | write                                                | avl           |
| `onboarding_invite`              | 협력사 등록 초대           | supplier:write                                                    | write (stops on duplicates)                          | onboarding    |
| `onboarding_invitations`         | 협력사 초대 현황           | supplier:read                                                     | read                                                 | onboarding    |
| `onboarding_invitation_resend`   | 협력사 초대 재발송         | supplier:write                                                    | write, app-only                                      | onboarding    |
| `onboarding_invitation_revoke`   | 협력사 초대 취소           | supplier:write                                                    | write, app-only                                      | onboarding    |
| `onboarding_queue`               | 협력사 등록 심사 목록      | supplier:read                                                     | read                                                 | onboarding    |
| `onboarding_get`                 | 협력사 등록 신청서 상세    | supplier:read                                                     | read                                                 | onboarding    |
| `onboarding_decide`              | 협력사 등록 심사 결정      | supplier:write (+ supplier:approve for approve/reject)            | write, app-only                                      | onboarding    |
| `onboarding_reveal_account`      | 대금 계좌번호 확인         | supplier:approve                                                  | read, app-only, audited                              | onboarding    |
| `supplier_documents`             | 협력사 서류 조회           | supplier:read                                                     | read                                                 | onboarding    |
| `supplier_document_review`       | 협력사 서류 확인/반려      | supplier:write                                                    | write, app-only                                      | onboarding    |
| `supplier_document_open`         | 협력사 서류 파일 열기      | supplier:read                                                     | read, app-only (5-minute signed link)                | onboarding    |
| `avl_change_status`              | AVL 상태 변경              | supplier:write (+ supplier:approve except restoring to candidate) | write, app-only                                      | avl           |
| `item_update`                    | 품목 수정                  | masterdata:write                                                  | write                                                | items         |
| `import_template`                | 일괄 등록 양식             | masterdata:read                                                   | read (10-minute signed link)                         | imports       |
| `import_stage`                   | 일괄 등록 검증 (행 데이터) | masterdata:read + write permission of the kind                    | stage (no master data change)                        | imports       |
| `import_stage_file`              | 일괄 등록 파일 검증        | masterdata:read + write permission of the kind                    | stage, app-only                                      | imports       |
| `import_batches`                 | 일괄 등록 이력             | masterdata:read                                                   | read (one with `batchId`)                            | imports       |
| `import_commit`                  | 일괄 등록 반영             | masterdata:read + write permission of the kind                    | write, app-only                                      | imports       |
| `import_discard`                 | 일괄 등록 취소             | masterdata:read + write permission of the kind                    | write, app-only                                      | imports       |
| `import_report_link`             | 검증 결과 파일             | masterdata:read                                                   | read, app-only (10-minute signed link)               | imports       |
| `rfx_list`                       | RFx 목록                   | rfx:read                                                          | read                                                 | rfx           |
| `rfx_get`                        | RFx 상세                   | rfx:read                                                          | read (amounts hidden until opened)                   | rfx           |
| `rfx_create`                     | RFx 작성                   | rfx:write                                                         | write (draft; suggests suppliers)                    | rfx           |
| `rfx_update`                     | RFx 수정 (작성중)          | rfx:write                                                         | write (draft; suggests suppliers)                    | rfx           |
| `rfx_publish`                    | RFx 발송                   | rfx:write                                                         | write, app-only (mails suppliers)                    | rfx           |
| `rfx_answer`                     | RFx 질문 답변·공지         | rfx:write                                                         | write (mails suppliers)                              | rfx           |
| `rfx_extend`                     | RFx 마감 변경              | rfx:write                                                         | write (mails suppliers)                              | rfx           |
| `rfx_open`                       | RFx 개찰                   | rfx:open                                                          | write, app-only                                      | rfx           |
| `rfx_compare`                    | RFx 견적 비교              | rfx:read                                                          | read (opened rounds only; `lineId`: costs)           | rfx           |
| `rfx_new_round`                  | RFx 재견적 (다음 차수)     | rfx:write                                                         | write, app-only                                      | rfx           |
| `rfx_award_propose`              | RFx 낙찰 상신              | rfx:award                                                         | write, app-only (starts approval)                    | rfx           |
| `rfx_cancel`                     | RFx 취소                   | rfx:write                                                         | write, app-only                                      | rfx           |
| `price_list`                     | 단가 조회                  | price:read                                                        | read (as of a date, history, expiring)               | prices        |
| `price_get`                      | 단가 보기                  | price:read                                                        | read, app-only                                       | prices        |
| `price_set`                      | 단가 등록                  | price:write                                                       | write (reason audited)                               | prices        |
| `price_end`                      | 단가 종료                  | price:write                                                       | write, app-only                                      | prices        |
| `should_cost_set`                | 적정 원가 등록             | price:write                                                       | write                                                | prices        |
| `should_cost_get`                | 적정 원가 조회             | price:read                                                        | read                                                 | prices        |
| `auction_list`                   | 역경매 목록                | rfx:read                                                          | read                                                 | auctions      |
| `auction_get`                    | 역경매 현황                | rfx:read                                                          | read (live ranking)                                  | auctions      |
| `auction_create`                 | 역경매 작성                | auction:manage                                                    | write (draft; from an RFQ)                           | auctions      |
| `auction_update`                 | 역경매 수정 (작성중)       | auction:manage                                                    | write (draft)                                        | auctions      |
| `auction_publish`                | 역경매 공지                | auction:manage                                                    | write, app-only (mails suppliers)                    | auctions      |
| `auction_extend`                 | 역경매 연장                | auction:manage                                                    | write, app-only (mails suppliers)                    | auctions      |
| `auction_cancel`                 | 역경매 취소                | auction:manage                                                    | write, app-only                                      | auctions      |
| `auction_award_propose`          | 역경매 낙찰 상신           | rfx:award                                                         | write, app-only (starts approval)                    | auctions      |
| `contract_clause_list`           | 계약 조항 라이브러리       | contract:read                                                     | read                                                 | contracts     |
| `contract_clause_save`           | 계약 조항 등록·수정        | contract:write                                                    | write (library)                                      | contracts     |
| `contract_template_list`         | 계약 템플릿 목록           | contract:read                                                     | read (one with `templateId`/`code`)                  | contracts     |
| `contract_template_save`         | 계약 템플릿 등록·수정      | contract:write                                                    | write (library)                                      | contracts     |
| `contract_list`                  | 계약 목록                  | contract:read                                                     | read (`expiringWithinDays`)                          | contracts     |
| `contract_get`                   | 계약 보기                  | contract:read                                                     | read (any version)                                   | contracts     |
| `contract_create`                | 계약 작성                  | contract:write                                                    | write (draft v1 from a template)                     | contracts     |
| `contract_update`                | 계약 수정 (새 버전)        | contract:write                                                    | write (draft / changes requested)                    | contracts     |
| `contract_diff`                  | 계약 버전 비교             | contract:read                                                     | read                                                 | contracts     |
| `contract_comment`               | 계약 의견 남기기           | contract:write                                                    | write (mails the supplier once sent)                 | contracts     |
| `contract_submit`                | 계약 결재 상신             | contract:write                                                    | write, app-only (starts approval)                    | contracts     |
| `contract_cancel`                | 계약 진행 취소             | contract:write                                                    | write, app-only                                      | contracts     |
| `contract_terminate`             | 계약 해지                  | contract:write                                                    | write, app-only (mails the supplier)                 | contracts     |
| `contract_derive`                | 갱신·변경 계약 작성        | contract:write                                                    | write (draft; `relation`)                            | contracts     |
| `evaluation_template_list`       | 협력사 평가표 목록         | evaluation:read                                                   | read (one with `templateId`/`code`)                  | performance   |
| `evaluation_template_save`       | 협력사 평가표 등록·수정    | evaluation:manage                                                 | write (new revision)                                 | performance   |
| `evaluation_cycle_list`          | 협력사 평가 회차 목록      | evaluation:read                                                   | read (`mine`: my pending sheets)                     | performance   |
| `evaluation_cycle_get`           | 협력사 평가 회차 보기      | evaluation:read                                                   | read                                                 | performance   |
| `evaluation_cycle_create`        | 협력사 평가 회차 만들기    | evaluation:manage                                                 | write (draft)                                        | performance   |
| `evaluation_cycle_update`        | 협력사 평가 회차 수정      | evaluation:manage                                                 | write (draft; due date later)                        | performance   |
| `evaluation_cycle_start`         | 협력사 평가 시작           | evaluation:manage                                                 | write, app-only (mails evaluators)                   | performance   |
| `evaluation_cycle_close`         | 협력사 평가 입력 마감      | evaluation:manage                                                 | write, app-only                                      | performance   |
| `evaluation_cycle_submit`        | 협력사 평가 결과 결재 상신 | evaluation:manage                                                 | write, app-only (starts approval)                    | performance   |
| `evaluation_cycle_cancel`        | 협력사 평가 회차 취소      | evaluation:manage                                                 | write, app-only                                      | performance   |
| `evaluation_sheet`               | 내 협력사 평가표           | evaluation:write                                                  | read (own areas)                                     | performance   |
| `evaluation_score_save`          | 협력사 평가 점수 입력      | evaluation:write                                                  | write (scoring)                                      | performance   |
| `evaluation_scorecard_get`       | 협력사 평가 결과 보기      | evaluation:read                                                   | read                                                 | performance   |
| `evaluation_feedback`            | 평가 종합 의견 작성        | evaluation:manage                                                 | write (until approval)                               | performance   |
| `evaluation_adjust`              | 평가 점수 조정             | evaluation:manage                                                 | write, app-only (review)                             | performance   |
| `evaluation_objection_resolve`   | 평가 이의신청 처리         | evaluation:manage                                                 | write, app-only (mails the supplier)                 | performance   |
| `car_list`                       | 시정조치 요구(CAR) 목록    | car:read                                                          | read (`overdue`)                                     | performance   |
| `car_get`                        | 시정조치 요구(CAR) 보기    | car:read                                                          | read                                                 | performance   |
| `car_create`                     | 시정조치 요구(CAR) 작성    | car:write                                                         | write (draft; prefilled from a scorecard)            | performance   |
| `car_update`                     | 시정조치 요구(CAR) 수정    | car:write                                                         | write (draft; due dates after issue)                 | performance   |
| `car_issue`                      | 시정조치 요구(CAR) 발행    | car:write                                                         | write, app-only (mails the supplier)                 | performance   |
| `car_review`                     | 시정조치 회신 검토         | car:write                                                         | write, app-only (accept / reject)                    | performance   |
| `car_cancel`                     | 시정조치 요구(CAR) 취소    | car:write                                                         | write, app-only                                      | performance   |
| `car_attachment_open`            | 시정조치 첨부 열기         | car:read                                                          | read, app-only (signed link)                         | —             |
| `po_list`                        | 발주 목록                  | po:read                                                           | read (`awaitingAck`, `overdue`, `mine`)              | orders        |
| `po_get`                         | 발주 보기                  | po:read                                                           | read                                                 | orders        |
| `po_delivery`                    | 납기 일정                  | po:read                                                           | read (`from`/`to`, `overdueOnly`)                    | orders        |
| `po_create`                      | 발주 작성                  | po:write                                                          | write (draft from RFx/auction award or price master) | orders        |
| `po_update`                      | 발주 수정                  | po:write                                                          | write (draft only)                                   | orders        |
| `po_submit`                      | 발주 발행                  | po:write                                                          | write, app-only (issue or approval)                  | orders        |
| `po_cancel`                      | 발주 취소                  | po:write                                                          | write, app-only (mails the supplier)                 | orders        |
| `po_close`                       | 발주 잔량 마감             | po:write                                                          | write, app-only                                      | orders        |
| `po_change_request`              | 발주 변경 요청             | po:write                                                          | write (mails the supplier)                           | orders        |
| `po_change_decide`               | 협력사 제안 수락/거절      | po:write                                                          | write, app-only                                      | orders        |
| `po_receive`                     | 입고 처리                  | po:write                                                          | write, app-only                                      | orders        |
| `asn_list`                       | 출하 통지 목록             | po:read                                                           | read                                                 | orders        |
| `asn_get`                        | 출하 통지 보기             | po:read                                                           | read, app-only                                       | orders        |
| `asn_packing_open`               | 포장 명세서 열기           | po:read                                                           | read, app-only (signed link)                         | orders        |
| `inspection_plan_list`           | 수입검사 기준 목록         | quality:read                                                      | read                                                 | quality       |
| `inspection_plan_get`            | 수입검사 기준 보기         | quality:read                                                      | read (`lotSize`: ISO 2859-1 sampling)                | quality       |
| `inspection_plan_save`           | 수입검사 기준 저장         | quality:manage                                                    | write (aql/fixed/full/skip, characteristics)         | quality       |
| `inspection_list`                | 수입검사 로트              | quality:read                                                      | read (`statuses`, `poId`)                            | quality       |
| `inspection_get`                 | 검사 로트 보기             | quality:read                                                      | read                                                 | quality       |
| `inspection_record`              | 검사 결과 입력             | quality:write                                                     | write, app-only (rejection opens an NCR)             | quality       |
| `ncr_list`                       | 부적합 보고서 목록         | quality:read                                                      | read (`open`, `source`)                              | quality       |
| `ncr_get`                        | 부적합 보고서 보기         | quality:read                                                      | read                                                 | quality       |
| `ncr_create`                     | 부적합 보고서 작성         | quality:write                                                     | write (process/customer/other)                       | quality       |
| `ncr_update`                     | 부적합 보고서 수정         | quality:write                                                     | write (claim changes mail the supplier)              | quality       |
| `ncr_dispose`                    | 부적합 처분                | quality:manage                                                    | write, app-only (moves quantities on the PO)         | quality       |
| `ncr_issue`                      | 협력사 통보                | quality:write                                                     | write, app-only (optional 8D CAR)                    | quality       |
| `ncr_close`                      | 부적합 종결                | quality:write                                                     | write, app-only                                      | quality       |
| `ncr_cancel`                     | 부적합 취소                | quality:write                                                     | write, app-only (not for incoming)                   | quality       |
| `ncr_attachment_add`             | 부적합 사진·자료 첨부      | quality:write                                                     | write, app-only                                      | quality       |
| `ncr_attachment_open`            | 부적합 첨부 열기           | quality:read                                                      | read, app-only (signed link)                         | quality       |
| `ppap_list`                      | PPAP 목록                  | quality:read                                                      | read (`open`)                                        | quality       |
| `ppap_get`                       | PPAP 보기                  | quality:read                                                      | read                                                 | quality       |
| `ppap_create`                    | PPAP 작성                  | quality:write                                                     | write (draft, level 1–5)                             | quality       |
| `ppap_update`                    | PPAP 수정                  | quality:write                                                     | write                                                | quality       |
| `ppap_request`                   | PPAP 요청 발송             | quality:write                                                     | write, app-only (mails the supplier)                 | quality       |
| `ppap_review`                    | PPAP 판정                  | quality:manage                                                    | write, app-only (AVL approved/conditional)           | quality       |
| `ppap_cancel`                    | PPAP 취소                  | quality:write                                                     | write, app-only                                      | quality       |
| `ppap_file_open`                 | PPAP 자료 열기             | quality:read                                                      | read, app-only (signed link)                         | quality       |
| `risk_dashboard`                 | 공급 리스크 현황           | risk:read                                                         | read                                                 | risk          |
| `risk_list`                      | 협력사 리스크 목록         | risk:read                                                         | read (`levels`, `dimension`)                         | risk          |
| `risk_get`                       | 협력사 리스크 보기         | risk:read                                                         | read                                                 | risk          |
| `risk_recompute`                 | 리스크 다시 계산           | risk:write                                                        | write, app-only                                      | risk          |
| `risk_single_source`             | 단일 공급원 품목           | risk:read                                                         | read (`riskyOnly`)                                   | risk          |
| `risk_event_list`                | 리스크 이벤트 목록         | risk:read                                                         | read (`open`)                                        | risk          |
| `risk_event_create`              | 리스크 이벤트 등록         | risk:write                                                        | write (recomputes the score)                         | risk          |
| `risk_event_update`              | 리스크 이벤트 갱신         | risk:write                                                        | write                                                | risk          |
| `risk_event_close`               | 리스크 이벤트 종결         | risk:write                                                        | write, app-only                                      | risk          |
| `risk_financial_list`            | 협력사 재무 정보           | risk:read                                                         | read                                                 | risk          |
| `risk_financial_set`             | 재무 정보 등록             | risk:write                                                        | write (millions of KRW)                              | risk          |
| `esg_questionnaire_list`         | ESG 설문지 목록            | risk:read                                                         | read (one with `code`)                               | risk          |
| `esg_questionnaire_save`         | ESG 설문지 저장            | risk:manage                                                       | write (new version once used)                        | risk          |
| `esg_campaign_list`              | ESG 자가진단 캠페인        | risk:read                                                         | read                                                 | risk          |
| `esg_campaign_get`               | ESG 캠페인 보기            | risk:read                                                         | read                                                 | risk          |
| `esg_campaign_create`            | ESG 캠페인 작성            | risk:write                                                        | write (draft)                                        | risk          |
| `esg_campaign_update`            | ESG 캠페인 수정            | risk:write                                                        | write (mails suppliers added to an open campaign)    | risk          |
| `esg_campaign_launch`            | ESG 캠페인 발송            | risk:write                                                        | write, app-only (mails suppliers)                    | risk          |
| `esg_campaign_close`             | ESG 캠페인 마감            | risk:write                                                        | write, app-only (unanswered → expired)               | risk          |
| `esg_campaign_cancel`            | ESG 캠페인 취소            | risk:write                                                        | write, app-only                                      | risk          |
| `esg_response_get`               | ESG 응답 보기              | risk:read                                                         | read                                                 | risk          |
| `esg_response_review`            | ESG 응답 확정·보완 요청    | risk:manage                                                       | write, app-only                                      | risk          |
| `esg_file_open`                  | ESG 증빙 열기              | risk:read                                                         | read, app-only (signed link)                         | risk          |
| `esg_minerals_report`            | 분쟁광물 보고서            | risk:read                                                         | read (`metal`, `issuesOnly`)                         | risk          |
| `analytics_overview`             | 구매 성과 현황             | analytics:read                                                    | read (spend and savings only with analytics:spend)   | analytics     |
| `analytics_spend`                | 지출 분석 (스펜드 큐브)    | analytics:spend                                                   | read (`basis`, `by`, `split`, filters, `contracted`) | analytics     |
| `analytics_savings`              | 절감 실적                  | analytics:spend                                                   | read                                                 | analytics     |
| `analytics_performance`          | 납기·품질 지표             | analytics:read                                                    | read (`metric`: delivery/quality, `by`)              | analytics     |
| `analytics_supplier`             | 협력사 성과 분석           | analytics:read                                                    | read                                                 | analytics     |
| `agenda_get`                     | 내 할 일                   | masterdata:read                                                   | read (`days`, `waitingOn`)                           | notifications |
| `notification_list`              | 알림함                     | masterdata:read                                                   | read (`unreadOnly`, `topic`, `before`)               | notifications |
| `notification_read`              | 알림 읽음 처리             | masterdata:read                                                   | write, app-only, idempotent (own notifications only) | notifications |
| `notification_settings`          | 알림 메일 설정             | masterdata:read                                                   | read; write with `preferences` (own only)            | notifications |
| `fx_rate_list`                   | 환율 목록                  | masterdata:read                                                   | read (flags currencies without a rate)               | analytics     |
| `fx_rate_set`                    | 환율 등록                  | masterdata:write                                                  | write (upsert per currency and date)                 | analytics     |
| `fx_rate_delete`                 | 환율 삭제                  | masterdata:write                                                  | write, app-only                                      | analytics     |
| `approval_list`                  | 결재함                     | rfx:read (inbox/all also approval:act)                            | read                                                 | approvals     |
| `approval_get`                   | 결재 문서                  | rfx:read (requester or approval:act)                              | read                                                 | approvals     |
| `approval_decide`                | 결재 승인/반려             | rfx:read (approvers with approval:act, or their delegates)        | write, app-only                                      | approvals     |
| `approval_withdraw`              | 결재 회수                  | rfx:read (requester only)                                         | write, app-only                                      | approvals     |
| `approval_delegation_list`       | 결재 위임                  | rfx:read                                                          | read (`draft` prefills the form)                     | approvals     |
| `approval_delegation_candidates` | 대결자 찾기                | rfx:read                                                          | read, app-only                                       | approvals     |
| `approval_delegation_create`     | 결재 위임 등록             | approval:act                                                      | write, app-only                                      | approvals     |
| `approval_delegation_revoke`     | 결재 위임 취소             | rfx:read (delegator, delegate or admin)                           | write, app-only                                      | approvals     |

## Onboarding rules

- `supplier_create` and `onboarding_invite` check for duplicates themselves. The same business registration number is always refused; a similar name stops the call until the user confirms and it is repeated with `allowSimilar=true`.
- Flow: `onboarding_invite` → the supplier registers from the link (company + own portal account) → fills the application in the portal (company details, categories, bank account, documents) → submits. The supplier moves from 잠재 to 심사중 (pending).
- Submission needs: CEO and address, one contact, one category, the bank account, and a business licence and bank statement (not rejected).
- Approval also needs both required documents verified, and makes the supplier 승인 (approved). 보완 요청 (return) sends it back for edits; 반려 (reject) closes the application and the supplier returns to 잠재.
- Certificates (ISO/IATF/other) need an expiry date. Suppliers get reminders 60, 30 and 7 days before expiry and on expiry, once per threshold. A renewal supersedes the previous document.
- An invitation link is single-use. Re-sending issues a new link and invalidates the old one. An invitation cannot be used to take over an existing approved supplier or someone else's business number.

## BOM and AVL rules

- `item_create` stops on the same name and specification, drawing number or maker part number unless `allowSimilar=true`. Other similar names are only listed in the result.
- `bom_explode` with `sourcing=true` adds the AVL coverage of the purchased parts.
- A BOM is per item × type (manufacturing/engineering) × revision. Only a draft can be edited; releasing a draft makes the previous released revision obsolete (effective-to = release date). At most one released and one draft revision exist at a time.
- Explosion follows `make` lines into the component's released BOM. Extended quantity = parent qty × line qty ÷ base qty × (1 + scrap%). `buy` and `consigned` lines are leaves.
- A BOM result carries every released level below it in the view-only `_meta` payload, so the view opens sub-assemblies in place (accordion) without a request; the model still gets one level. If the host drops `_meta`, the view loads a level when it is opened.
- Cycles are rejected on create/edit by walking released BOMs.
- AVL entries attach to an item or to a category; an item inherits entries from its category chain (nearest wins) and item-level entries override them. A source is _usable_ when the entry is approved/conditional, the supplier is approved, and today is inside the validity dates. Approved + conditional shares may not exceed 100%.
- Coverage risk per material: none (no usable source), single, multi.

## Import rules

- Write permission per kind: suppliers `supplier:write`, items `masterdata:write`, BOM `bom:write`.
- Order: items first, then BOMs (components must exist). Suppliers are independent.
- `import_stage` / `import_stage_file` only validate. The view shows every row as 신규/수정/건너뜀/오류 with messages; the person commits with `import_commit` (all-or-nothing, or excluding error rows). Commit re-validates against current data; a batch expires 24 hours after validation.
- Suppliers: registered business numbers are skipped; new suppliers start as 잠재. Items: an existing code updates non-empty cells; type and unit are fixed. BOM: rows with the same parent/type/revision form one BOM, imported whole; a draft revision is replaced, a released one is refused; cycles in the file are reported.
- Template and validation report (the uploaded rows plus result columns, re-uploadable) are xlsx files behind signed links. See ADR-0008.

## RFx and approval rules

- A draft returned by `rfx_create`, `rfx_update` or `rfx_get` lists the usable AVL suppliers that are not invited yet.
- Flow: `rfx_create` (draft, by conversation) → [발송] in the view → suppliers quote, decline or ask in the portal → the round closes at the deadline (worker) → [개찰] by a holder of `rfx:open` → `rfx_compare` → [재견적] or [결재 올리기] → `approvals` view → awarded.
- RFQ/RFP are sealed: before opening, buyers see who submitted, not amounts. Early opening is allowed once everyone in the round has responded. Suppliers can resubmit until the deadline.
- RFQ/RFP invite approved suppliers only; an RFI may also invite prospects and suppliers under review. `inviteAvl` invites the usable AVL sources of the lines' items.
- TCO per line = unit price × max(quantity, MOQ) + one-time cost. Ranks use TCO.
- Award: per-line supplier choice, split quantities allowed up to the requested quantity. Default approval steps: purchasing manager; from KRW 100M, purchasing manager → executive. The requester cannot approve, one person decides at most one step, and a rejection needs a comment. Rejected or withdrawn awards return the RFx to 개찰 완료. See ADR-0009.
- Delegation (대결): an approver hands their approval authority to a colleague for whole days (KST, at most 90), for all or some approval types. The delegate decides on their behalf, the step records both, and the approver is mailed. A delegate never decides the approver's own request, one person's authority (directly or through a delegate) decides at most one step, and delegated authority cannot be passed on. Administrators can register one for an absent approver in the console. See ADR-0019.
- The portal never shows target prices, other suppliers' participation or prices, or who asked a publicly answered question.

## Price and cost rules

- An approved award writes the awarded unit prices to the price master, valid from the approval day. `price_set` is for negotiated changes; a new price closes the previous one of the same item × supplier × currency × quantity tier the day before, and supersedes prices that start inside its range. Nothing is deleted.
- `price_list` shows current and upcoming prices by default; `states` adds history, `asOf` answers "what applied on date X", and `expiringWithinDays` finds prices to renegotiate.
- `rfx_create` with `costBreakdown: optional|required` asks suppliers for per-unit cost lines (material, process, overhead, logistics, profit, other). They must add up to the unit price. Breakdowns stay sealed until opening.
- `rfx_compare` shows the current price and should-cost per line; `rfx_compare` with a `lineId` compares the categories and flags those more than 10 % above the should-cost. See ADR-0010.

## Reverse auction rules

- Flow: `auction_create` (draft; `fromRfxId` takes lines and full bidders from an opened RFQ) → [공지] in the view → suppliers accept the rules and bid in the portal → the auction closes by the clock (soft close extends it) → [결재 올리기] → `approvals` view → awarded, and prices go to the price master.
- Lot auction: every bid prices all lines and the total ranks it. A new bid must be at or below the ceiling and at least the decrement below the supplier's own previous best.
- Suppliers see their rank (and the best total with `visibility: price`), never competitors or target prices. See ADR-0011.

## Contract rules

- `contract_derive` starts a new contract from an active one: `renewal` for the next period, `amendment` to replace the current text.
- Flow: `contract_create` (from a template; v1) → `contract_update` (each change is a new version) → [결재 올리기] in the view → `approvals` view → the supplier reviews in the portal and signs or requests changes → revise and resubmit, or active.
- Placeholders (`{{supplier.name}}`, `{{contract.paymentTerms}}`, `{{var.보증기간}}`, …) are filled from the contract; a version with unresolved ones cannot be submitted. Mandatory template clauses cannot be removed; clauses that differ from the library are flagged to approvers.
- Approvals and signatures refer to the version's SHA-256; the supplier can only sign the exact text the page showed. Contracts without an amount take the strictest approval line.
- The hourly clock reminds the owner 90/30/7 days before the notice deadline (auto-renewing) or the end date, renews auto-renewing contracts and expires the rest. See ADR-0012.

## Evaluation and CAR rules

- Flow: `evaluation_cycle_create` (template, period, suppliers, evaluators per area) → [평가 시작] in the view → evaluators fill `evaluation_sheet` / `evaluation_score_save` → [입력 마감] → review: `evaluation_adjust` and `evaluation_feedback` → [결재 올리기] → `approvals` view → published to suppliers.
- Weights add up to 100. Ratings 1–5 become 0–100; metrics map to scores through bands. Several evaluators on one area are averaged; N/A criteria drop out of the total instead of counting as zero.
- Automatic metrics (certificates, contract coverage, RFx response rate and price index, PO on-time delivery `po_otd`, receipt PPM `receipt_ppm`, lot acceptance rate `inspection_lar` and accepted ESG self-assessment score `esg_score`) are measured at start and at close. The seeded templates still take PPM and OTD as manual entries; switch a criterion's source to measure them from orders.
- Every adjustment needs a reason and keeps the original value. Only complete scorecards can be submitted.
- Publication updates the supplier grade, mails suppliers, and drafts a CAR for each CAR grade, prefilled with the weak criteria. Drafts are reviewed and issued by a person ([발행]).
- Suppliers can object within the objection period, one open objection at a time; an accepted objection may adjust scores and recomputes the grade. Evaluator names and comments are never shown in the portal.
- CAR: issued → the supplier submits an 8D-style plan → accept/reject → completion report with evidence → accept → closed. Reminders: plan 3 days before, completion 7 days before, and on the due day with escalation to the owner. See ADR-0013.

## Purchase order rules

- Flow: `po_create` (from an awarded RFx or auction, or manual lines priced from the price master) → [발행] in the `orders` view → issued directly when the award covers every line, else the `approvals` view → the supplier confirms in the portal → shipping notices → [입고].
- The supplier confirms every line with a promised date. A later date, another quantity or price, or a split becomes a proposal the buyer accepts or rejects ([협력사 제안 검토]); otherwise the order is confirmed at once.
- `po_change_request` on an issued order applies at once and asks the supplier to confirm again; on a confirmed order the supplier must accept it in the portal. Requests carry the order revision and are rejected when it is stale. One open request at a time.
- Suppliers propose promised dates, never requested dates. Lines with shipped or received goods cannot be cancelled or split, and their quantity cannot drop below what has moved.
- Receipts take accepted and rejected quantities (rejects need a reason). The order closes when every open line is complete; [잔량 마감] ends the remainder with a reason.
- Reminders: acknowledgement overdue, due in 3 days (unless covered by receipts and shipments), and late, each sent once. OTD (`po_otd`, 1 day of grace) and PPM (`receipt_ppm`) feed supplier evaluations. See ADR-0014.

## Quality rules

- `inspection_plan_get` with a `lotSize` also returns the sample size and Ac/Re for that lot.
- Inspection: `inspection_plan_save` per item (optionally per supplier) → a receipt opens a lot for each line with an active plan → [검사 결과 입력] in the `quality` view. Out-of-spec measurements count as defects; the lot is rejected at Re or on any critical defect.
- The order cannot complete or be short-closed while a lot is pending or a rejected lot has no disposition.
- A rejected lot opens an incoming NCR. [처분]: return and scrap reject the lot, sort rejects the defectives found, rework and use-as-is keep it. Rejected quantity reopens the line for a replacement.
- [협력사 통보] mails the supplier and can issue an 8D CAR. The supplier acknowledges or disputes in the portal. An NCR closes after its disposition and its CAR are done.
- PPAP: `ppap_create` → [협력사에 요청] → the supplier uploads per element and submits → [판정] per element: approve (AVL approved), interim with an expiry (AVL conditional), or reject (new round). Reminders 5 days before due, overdue, and 14 days before interim expiry. See ADR-0015.

## Risk and ESG rules

- Risk is 0–100 (higher is riskier) over five dimensions: financial, supply concentration, quality & delivery, compliance & ESG, risk events. Each factor maps to a score by fixed bands, and `risk_get` lists them. The overall score is the weighted average of the dimensions that have data, but never more than 15 below the worst one. Levels: 25 medium, 50 high, 75 critical.
- Scores are recomputed every six hours, and at once after an event, a financial statement, an ESG review or a campaign close. Risk managers (`risk:manage`) are mailed when a supplier rises to high or critical.
- Single source means an active item with exactly one valid approved or conditional item-level AVL entry. Order concentration compares 12 months of issued order value within each currency.
- Financial figures (millions of KRW) come only from documents the user provides; never estimate them.
- ESG: `esg_campaign_create` (questionnaire, default `STD-ESG`; suppliers or `allApproved`) → [발송] → the supplier answers in the portal, uploads evidence and declares smelters → [확정] or [보완 요청] → the accepted score feeds compliance risk and the `esg_score` metric. [마감] expires unanswered responses. Reminders go 7 days before the due date and when it has passed. See ADR-0016.
- Conflict minerals: `esg_minerals_report` rolls up the latest declarations for CMRT/EMRT answers. Non-conformant or unknown smelters, and 3TG metals without smelters, are flagged.

## Analytics rules

- Amounts are converted to KRW at the latest rate valid on the transaction date (`fx_rate_set`). Amounts without a rate are reported as unconverted, never guessed.
- The default period is year to date, compared with the same days a year earlier; at most three years.
- Spend basis: ordered (issue date; closed orders count what was received) or received (accepted quantities). Contracted means priced from the price master or an award, or ordered from an RFx, auction or contract.
- Savings: (baseline − award price) × quantity on RFx and auction awards. Baselines in order: last order price or price master (hard, 원가 절감), then target, first-round quotes, auction baseline or ceiling (soft, 원가 회피). The price effect compares with the average price of the previous 365 days.
- OTD uses the promised date, else the need date, with 1 day of grace, like the `po_otd` metric. Open lines not yet due are pending and stay out of the rate.
- PPM is on receipts, LAR on inspected lots, NCRs by creation date. Targets: OTD 95 %, PPM 500, LAR 98 %, contracted 80 %.
- `analytics:spend` gates amounts; quality users see delivery and quality only. Suppliers see their own delivery and quality KPIs in the portal, never amounts. See ADR-0017.

## Notification rules

- Every mail to an SRM user also lands in their inbox. Email per topic is immediate (default), a daily digest at 08:00 KST, or off; the inbox always keeps the notification. Mail to addresses without an active account is sent as before.
- Topics follow the related document: approval, sourcing, contract, order, quality, performance, onboarding, risk, general. Suppliers have no approval topic.
- Read notifications are deleted after 180 days. Unread ones are kept.
- `agenda_get` is computed on read from the documents the caller may see: what waits on them (overdue, today, within 3 days, later) and, within the horizon, what they wait on from suppliers, buyers or approvers. Suppliers see the same list on the portal home.
- The console 메일 발송함 lists outbound mail for `admin:system` and re-queues failed or unsent mail after SMTP is fixed. See ADR-0018.

## Connection profiles

The endpoint URL decides what one connection lists and returns (ADR-0032). Permissions and administrator switches apply first; a profile only narrows. Option names are read without regard to capitals, `-` and `_`, and `toolset` is accepted for `toolsets`. An option or a value the server does not know, `toolsets` that names nothing, and `profile`, `readonly` or `ui` given twice with different values are refused with HTTP 400 instead of being ignored. `toolsets` given more than once is added up.

| Parameter  | Values                          | Effect                                                                                                                                                                                            |
| ---------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profile`  | `standard` (default), `compact` | `compact` is for small context windows: listed schemas without lengths and upper limits, short instructions with a map from business words to tool names, and result text within a budget (below) |
| `toolsets` | names below, or `all` (default) | Only these work areas plus `core` are offered to the model. The other tools stay callable by views (app-only), or are not listed at all with `ui=off`                                             |
| `readonly` | `1`, `0` (default)              | No tool that changes data is listed, for the model or for views. `form_open` goes too, and results reach the views with every action flag off (`canEdit`, `can.*`), so they show no button        |
| `ui`       | `on` (default), `off`           | `off` is for hosts without MCP Apps: no views, no app-only tools, no `_meta.ui`, no `form_open`, and instructions that say there is no screen; with `compact`, results are text only              |

Example: `https://<mcp-host>/mcp?profile=compact&toolsets=orders,suppliers,items`

Result text on a compact connection:

- **A paged list** (a read tool that takes `page` and `pageSize`; its result counts the whole list in `total`) is sent as a page that fits in about 800 tokens. When the page that was asked for is longer, the server reads a smaller one that starts at the same row. Every page that has rows after it ends with the `page` and `pageSize` to go on with, so no row is skipped or repeated, and a page without that line is the last. The view still gets the page that was asked for.
- **Any other result** is sent whole up to about 1,500 tokens. Beyond that the middle is left out: the text keeps its start and its end (the closing lines often carry the IDs and the buttons of the view), and a line in between says how many lines are missing.
- **An error** is its message, within the same 1,500 tokens; of the things wrong with a call the first five are named and the rest counted. The code (`VALIDATION`, `NOT_FOUND`, ...) is in `structuredContent.error.code`, or in `_meta.code` where a compact connection without views sends text only. Arguments a schema refuses are answered by the server in the account's language, like any other tool error.

The instructions follow the connection too: a rule that names a tool is said only where that tool is offered, and a read-only or text-only connection is told what it cannot do.

A toolset is the tools of one view (the View column above); `core` holds the tools without a view. Cost of each on a compact connection, in tokens of the Gemma tokenizer for an account with every permission, Korean:

| Toolset         | Tool name prefixes                  | Tools | Tokens | Read-only tools | Tokens |
| --------------- | ----------------------------------- | ----: | -----: | --------------: | -----: |
| `core`          | `srm_`, `masterdata_`               |     3 |    289 |               2 |    167 |
| `suppliers`     | `supplier_`                         |     4 |    827 |               2 |    248 |
| `items`         | `item_`                             |     4 |    708 |               2 |    242 |
| `bom`           | `bom_`                              |     8 |  1,994 |               5 |    901 |
| `avl`           | `avl_`                              |     2 |    580 |               1 |    238 |
| `onboarding`    | `onboarding_`, `supplier_documents` |     5 |  1,040 |               4 |    668 |
| `imports`       | `import_`                           |     3 |    628 |               2 |    367 |
| `rfx`           | `rfx_`                              |     7 |  1,957 |               3 |    495 |
| `approvals`     | `approval_`                         |     3 |    451 |               3 |    451 |
| `prices`        | `price_`, `should_cost_`            |     4 |  1,161 |               2 |    399 |
| `auctions`      | `auction_`                          |     4 |  1,512 |               2 |    192 |
| `contracts`     | `contract_`                         |    11 |  3,051 |               5 |    788 |
| `performance`   | `evaluation_`, `car_`               |    14 |  3,209 |               7 |    811 |
| `orders`        | `po_`, `asn_`                       |     7 |  1,927 |               4 |    653 |
| `quality`       | `inspection_`, `ncr_`, `ppap_`      |    13 |  3,033 |               8 |  1,378 |
| `risk`          | `risk_`, `esg_`                     |    17 |  3,683 |              11 |  1,573 |
| `analytics`     | `analytics_`, `fx_rate_`            |     7 |  1,648 |               6 |  1,469 |
| `notifications` | `agenda_`, `notification_`          |     3 |    621 |               2 |    414 |
| `forms`         | `form_open`                         |     1 |    344 |               — |      — |
| All             |                                     |   120 | 28,628 |              71 | 11,420 |

Without any parameter the 120 tools cost 33,022 tokens (58,775 before ADR-0032). [Small context windows](small-context-hosts.md) has the settings for Goose with a local model.

## Conventions

- Names are `<domain>_<verb>`. The prefix groups tools in the console.
- Input schemas are Zod (`packages/shared/src/schemas`). Descriptions are in Korean for the end users' prompts.
- The listed JSON Schema is the Zod schema without what a model does not need (`$schema`, a `pattern` beside a `format`, largest-safe-integer limits). Calls are validated by Zod, so the listing never changes what a call accepts.
- Results return a short text summary for the model plus `structuredContent` for the view. Some hosts pass only the text to the model, so the text carries what the next call needs, above all IDs.
- A new tool has to fit the token budgets in `apps/server/test/mcp-profile.test.ts`, or raise them on purpose.
- Errors come back as tool results with `isError: true` and a stable code (`NOT_FOUND`, `CONFLICT`, `VALIDATION`, `FORBIDDEN`, `INVALID_STATE`). Internal errors are never leaked.
- Read-only tools set `readOnlyHint`, so hosts can skip confirmation prompts.

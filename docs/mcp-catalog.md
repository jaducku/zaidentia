# MCP Tool Catalog

Tools are registered per user: a tool appears only if the user's roles grant its permission and an administrator has not disabled it (console → MCP 도구 카탈로그).

| Tool                        | Title                    | Permission                                                        | Kind            | View      |
| --------------------------- | ------------------------ | ----------------------------------------------------------------- | --------------- | --------- |
| `srm_whoami`                | 내 정보 및 권한          | masterdata:read                                                   | read            | —         |
| `supplier_search`           | 협력사 검색              | supplier:read                                                     | read            | suppliers |
| `supplier_get`              | 협력사 상세              | supplier:read                                                     | read            | suppliers |
| `supplier_check_duplicates` | 협력사 중복 확인         | supplier:read                                                     | read            | —         |
| `supplier_create`           | 협력사 등록              | supplier:write                                                    | write           | suppliers |
| `supplier_update`           | 협력사 정보 수정         | supplier:write                                                    | write           | suppliers |
| `supplier_change_status`    | 협력사 상태 변경         | supplier:write (+ supplier:approve for approval transitions)      | write, app-only | suppliers |
| `item_search`               | 품목 검색                | masterdata:read                                                   | read            | items     |
| `item_create`               | 품목 등록                | masterdata:write                                                  | write           | items     |
| `masterdata_reference`      | 기준정보 코드 조회       | masterdata:read                                                   | read            | —         |
| `bom_get`                   | BOM 조회                 | bom:read                                                          | read            | bom       |
| `bom_explode`               | BOM 정전개               | bom:read                                                          | read            | bom       |
| `bom_where_used`            | BOM 역전개 (사용처)      | bom:read                                                          | read            | bom       |
| `bom_compare`               | BOM 리비전 비교          | bom:read                                                          | read            | bom       |
| `bom_sourcing_coverage`     | BOM 소싱 커버리지        | bom:read + supplier:read                                          | read            | bom       |
| `bom_create`                | BOM 작성                 | bom:write                                                         | write           | bom       |
| `bom_edit_lines`            | BOM 라인 수정 (작성중만) | bom:write                                                         | write           | bom       |
| `bom_revise`                | BOM 새 리비전            | bom:write                                                         | write           | bom       |
| `bom_release`               | BOM 확정                 | bom:write                                                         | write, app-only | bom       |
| `bom_discard_draft`         | 작성중 BOM 삭제          | bom:write                                                         | write, app-only | bom       |
| `avl_list`                  | AVL(승인 협력사) 조회    | supplier:read                                                     | read            | avl       |
| `avl_upsert`                | AVL 등록/수정            | supplier:write                                                    | write           | avl       |
| `avl_change_status`         | AVL 상태 변경            | supplier:write (+ supplier:approve except restoring to candidate) | write, app-only | avl       |

## BOM and AVL rules

- A BOM is per item × type (manufacturing/engineering) × revision. Only a draft can be edited; releasing a draft makes the previous released revision obsolete (effective-to = release date). At most one released and one draft revision exist at a time.
- Explosion follows `make` lines into the component's released BOM. Extended quantity = parent qty × line qty ÷ base qty × (1 + scrap%). `buy` and `consigned` lines are leaves.
- Cycles are rejected on create/edit by walking released BOMs.
- AVL entries attach to an item or to a category; an item inherits entries from its category chain (nearest wins) and item-level entries override them. A source is _usable_ when the entry is approved/conditional, the supplier is approved, and today is inside the validity dates. Approved + conditional shares may not exceed 100%.
- Coverage risk per material: none (no usable source), single, multi.

## Conventions

- Names are `<domain>_<verb>`. The prefix groups tools in the console.
- Input schemas are Zod (`packages/shared/src/schemas`). Descriptions are in Korean for the end users' prompts.
- Results return a short text summary for the model plus `structuredContent` for the view.
- Errors come back as tool results with `isError: true` and a stable code (`NOT_FOUND`, `CONFLICT`, `VALIDATION`, `FORBIDDEN`, `INVALID_STATE`). Internal errors are never leaked.
- Read-only tools set `readOnlyHint`, so hosts can skip confirmation prompts.

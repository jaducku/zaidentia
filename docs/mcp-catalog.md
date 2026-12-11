# MCP Tool Catalog

Tools are registered per user: a tool appears only if the user's roles grant its permission and an administrator has not disabled it (console → MCP 도구 카탈로그).

| Tool                        | Title              | Permission                                                   | Kind            | View      |
| --------------------------- | ------------------ | ------------------------------------------------------------ | --------------- | --------- |
| `srm_whoami`                | 내 정보 및 권한    | masterdata:read                                              | read            | —         |
| `supplier_search`           | 협력사 검색        | supplier:read                                                | read            | suppliers |
| `supplier_get`              | 협력사 상세        | supplier:read                                                | read            | suppliers |
| `supplier_check_duplicates` | 협력사 중복 확인   | supplier:read                                                | read            | —         |
| `supplier_create`           | 협력사 등록        | supplier:write                                               | write           | suppliers |
| `supplier_update`           | 협력사 정보 수정   | supplier:write                                               | write           | suppliers |
| `supplier_change_status`    | 협력사 상태 변경   | supplier:write (+ supplier:approve for approval transitions) | write, app-only | suppliers |
| `item_search`               | 품목 검색          | masterdata:read                                              | read            | items     |
| `item_create`               | 품목 등록          | masterdata:write                                             | write           | items     |
| `masterdata_reference`      | 기준정보 코드 조회 | masterdata:read                                              | read            | —         |

## Conventions

- Names are `<domain>_<verb>`. The prefix groups tools in the console.
- Input schemas are Zod (`packages/shared/src/schemas`). Descriptions are in Korean for the end users' prompts.
- Results return a short text summary for the model plus `structuredContent` for the view.
- Errors come back as tool results with `isError: true` and a stable code (`NOT_FOUND`, `CONFLICT`, `VALIDATION`, `FORBIDDEN`, `INVALID_STATE`). Internal errors are never leaked.
- Read-only tools set `readOnlyHint`, so hosts can skip confirmation prompts.

import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the server platform: auth, HTTP, MCP server, files, bootstrap reference data. */
export const en: Catalog = {
  // MCP server
  'Zaidentia SRM (제조업 협력사 관리) 서버입니다.':
    'This is the Zaidentia SRM (manufacturing supplier relationship management) server.',
  '- 업무 데이터는 항상 도구로 조회하고 추측하지 마세요.':
    '- Always look up business data with the tools; never guess.',
  '- 여러 건(목록)을 보여 달라는 요청에는 목록 도구(bom_list, supplier_search, item_search, po_list, *_list 등)를 한 번 호출하세요. 목록 화면에서 사용자가 행을 눌러 세부로 들어갑니다. 단건 조회 도구(*_get)를 여러 번 불러 목록을 만들지 마세요.':
    '- When the user asks to see several records (a list), call the list tool once (bom_list, supplier_search, item_search, po_list, the *_list tools). The user opens a record from the list view. Do not call a single-record tool (*_get) repeatedly to build a list.',
  '- 협력사·품목 등록과 협력사 초대는 중복을 스스로 확인합니다. 비슷한 후보가 있다는 응답을 받으면 사용자에게 보여주고, 다른 회사·품목이라고 확인받은 뒤에만 allowSimilar=true로 다시 실행하세요.':
    '- Registering a supplier or item and inviting a supplier check for duplicates themselves. If the answer names similar candidates, show them to the user and run again with allowSimilar=true only after the user confirmed that it is a different company or item.',
  '- BOM은 작성중(draft)일 때만 수정할 수 있습니다. 확정본을 바꾸려면 bom_revise로 새 리비전을 만드세요. 소싱 리스크는 bom_explode(sourcing=true)로 확인합니다.':
    '- A BOM can be edited only while it is a draft. To change a released BOM, create a new revision with bom_revise. Check sourcing risk with bom_explode(sourcing=true).',
  '- BOM은 작성중(draft)일 때만 수정할 수 있습니다. 확정본을 바꾸려면 bom_revise로 새 리비전을 만드세요.':
    '- A BOM can be edited only while it is a draft. To change a released BOM, create a new revision with bom_revise.',
  '- AVL에서 usable=true인 협력사만 견적·발주 대상으로 제안하세요.':
    '- Propose only suppliers with usable=true in the AVL for RFQs and purchase orders.',
  '- 신규 협력사는 직접 등록하기보다 onboarding_invite로 초대해 협력사가 포털에서 정보·서류를 직접 제출하게 하세요. 심사는 onboarding_queue → onboarding_get 화면에서 합니다.':
    '- Rather than registering new suppliers directly, invite them with onboarding_invite so they submit their details and documents in the portal themselves. Review them in the onboarding_queue → onboarding_get views.',
  '- 여러 건을 한꺼번에 등록할 때는 import_template으로 양식을 안내하고, 붙여넣은 표는 import_stage로 검증합니다. 반영은 사용자가 검증 결과 화면에서 직접 합니다. 순서: 품목 → BOM.':
    '- To register many records at once, explain the template with import_template and validate pasted tables with import_stage. The user applies them in the validation result view. Order: items → BOMs.',
  '- 승인/낙찰/개찰처럼 되돌리기 어려운 결정은 화면(MCP App)에서 사용자가 직접 수행합니다. 대신 처리할 수 없다고 안내하세요. 첨부 파일 열기, 초대 재발송, 알림 읽음 처리도 화면에서 합니다.':
    "- Decisions that are hard to undo, such as approvals, awards and bid openings, are made by the user in the views (MCP App). Explain that you cannot do them on the user's behalf. Opening attachments, re-sending invitations and marking notifications as read are also done in the views.",
  '- 사용자가 직접 입력할 화면(등록·수정 폼)을 원하면 form_open으로 해당 도구의 입력 화면을 여세요.':
    "- If the user wants to enter data themselves (a create or edit form), open the tool's input view with form_open.",
  '- 사용자에게 권한이 없는 도구는 노출되지 않습니다. 필요한 업무가 안 보이면 srm_whoami로 권한을 확인하세요.':
    "- Tools the user has no permission for are not listed. If a needed task is missing, check the user's permissions with srm_whoami.",
  '- 사용자에게 권한이 없는 도구는 노출되지 않습니다.':
    '- Tools the user has no permission for are not listed.',
  '- 응답·화면 언어는 사용자 계정 설정을 따릅니다. 사용자가 언어 변경을 원하면 srm_preferences_set으로 바꾸세요.':
    "- Responses and views follow the language set on the user's account. If the user wants another language, change it with srm_preferences_set.",
  '- 여러 건(목록)을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번 호출하세요. 단건 조회 도구(*_get)를 여러 번 불러 목록을 만들지 마세요.':
    '- When the user asks to see several records (a list), call the list tool (*_list, *_search) once. Do not call a single-record tool (*_get) repeatedly to build a list.',
  '- 소싱 리스크는 bom_explode(sourcing=true)로 확인합니다.':
    '- Check sourcing risk with bom_explode(sourcing=true).',
  '- 신규 협력사는 직접 등록하기보다 onboarding_invite로 초대해 협력사가 포털에서 정보·서류를 직접 제출하게 하세요.':
    '- Rather than registering new suppliers directly, invite them with onboarding_invite so they submit their details and documents in the portal themselves.',
  '- 응답 언어는 사용자 계정 설정을 따릅니다.': "- Responses follow the language set on the user's account.",
  '- 이 연결에는 화면이 없습니다. 도구 설명이 화면을 말하더라도 사용자는 볼 수 없으니, 결과는 글로 전하세요.':
    '- This connection has no views. Even where a tool description mentions a view or a screen, the user cannot see one, so give the result in text.',
  // Compact connections (ADR-0032)
  'Zaidentia SRM(제조업 협력사 관리) 서버입니다.':
    'This is the Zaidentia SRM (manufacturing supplier relationship management) server.',
  '- 업무 데이터는 반드시 도구로 조회하고 추측하지 마세요. ID는 조회 결과에 나온 값을 그대로 쓰고 지어내지 마세요.':
    '- Always look up business data with the tools; never guess. Use IDs exactly as a lookup returned them; never make one up.',
  '- 여러 건을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번만 호출하세요. 목록이 길면 글에는 앞의 몇 건만 오고 전체는 화면에 표시됩니다. 이어서 봐야 하면 결과 끝에 적힌 page·pageSize로 조회하세요.':
    '- When the user asks to see several records, call the list tool (*_list, *_search) once. A long list comes with only its first rows in the text; the whole list is shown on the screen. To read on, use the page and pageSize given at the end of the result.',
  '- 여러 건을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번만 호출하세요. 목록이 길면 앞의 몇 건만 옵니다. 더 필요하면 조건을 좁히거나 결과 끝에 적힌 page·pageSize로 이어서 조회하세요.':
    '- When the user asks to see several records, call the list tool (*_list, *_search) once. A long list comes with only its first rows. If you need more, narrow the filters or read on with the page and pageSize given at the end of the result.',
  '- 승인·낙찰·개찰·발송처럼 되돌리기 어려운 결정은 사용자가 화면에서 직접 합니다. 대신 처리할 수 없다고 안내하세요.':
    '- Decisions that are hard to undo, such as approving, awarding, opening bids or sending, are made by the user on the screen. Tell the user you cannot make them on their behalf.',
  '- 승인·낙찰·개찰·발송처럼 되돌리기 어려운 결정은 이 연결에서 할 수 없습니다. 사용자에게 SRM 화면에서 직접 하라고 안내하세요.':
    '- Decisions that are hard to undo, such as approving, awarding, opening bids or sending, cannot be made over this connection. Tell the user to make them on the SRM screen.',
  '- 등록·수정에 넣을 값이 많으면 form_open으로 입력 화면을 열어 사용자가 직접 입력하게 하세요.':
    '- When a create or update needs many values, open the input screen with form_open and let the user fill it in.',
  '- 이 연결은 조회 전용입니다. 등록·수정 요청은 할 수 없다고 안내하세요.':
    '- This connection is read-only. Tell the user that create and update requests cannot be done here.',
  '- 업무별 도구 이름: {0}': '- Tool names by work area: {0}',
  '… 가운데 {0}줄은 줄였습니다.': '… {0} line(s) in the middle were left out.',
  '… 긴 줄은 뒷부분을 줄였습니다.': '… the end of a long line was left out.',
  '전체 내용은 화면에 표시됩니다.': 'Everything is shown on the screen.',
  '조건을 좁힐 수 있으면 좁혀서 다시 조회하세요.':
    'If the tool has filters, narrow them and look it up again.',
  '… 이어서 보려면 page={0}, pageSize={1}로 조회하세요.':
    '… To read on, call again with page={0}, pageSize={1}.',
  '… 글이 길어 {0}건만 담았습니다. 이어서 보려면 page={1}, pageSize={2}로 조회하세요.':
    '… Only {0} row(s) fit here. To read on, call again with page={1}, pageSize={2}.',
  '전체 목록은 화면에 표시됩니다.': 'The whole list is shown on the screen.',
  'MCP 주소에 {0}이(가) 서로 다른 값으로 두 번 있습니다.':
    'The MCP URL gives {0} twice, with different values.',
  "MCP 주소의 '{0}'은(는) 모르는 옵션입니다. 쓸 수 있는 옵션: profile, toolsets, readonly, ui":
    "Unknown option '{0}' in the MCP URL. Available options: profile, toolsets, readonly, ui",
  "MCP 주소의 {0} 값 '{1}'을(를) 알 수 없습니다. on 또는 off를 쓰세요.":
    "Unknown value '{1}' for {0} in the MCP URL. Use on or off.",
  "MCP 주소의 profile 값 '{0}'을(를) 알 수 없습니다. standard 또는 compact를 쓰세요.":
    "Unknown profile '{0}' in the MCP URL. Use standard or compact.",
  "MCP 주소의 toolsets 값 '{0}'을(를) 알 수 없습니다. 쓸 수 있는 값: {1}":
    "Unknown toolsets '{0}' in the MCP URL. Available: {1}",
  'MCP 주소의 toolsets에 값이 없습니다. 쓸 수 있는 값: {0}':
    'toolsets in the MCP URL names nothing. Available: {0}',
  입력: 'input',
  '입력값 오류 - {0}': 'Invalid input - {0}',
  '처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.': 'Something went wrong. Please try again shortly.',
  '화면({0})이 빌드되지 않았습니다. <code>pnpm --filter @zaidentia/mcp-ui build</code>를 실행하세요.':
    'The view ({0}) has not been built. Run <code>pnpm --filter @zaidentia/mcp-ui build</code>.',
  '기타 클라이언트': 'Other clients',
  '알 수 없음': 'Unknown',
  '(삭제된 사용자)': '(deleted user)',

  // Errors and files
  '{0}을(를) 찾을 수 없습니다: {1}': '{0} not found: {1}',
  '권한이 없습니다': 'You do not have permission',
  '권한이 없습니다 ({0})': 'You do not have permission ({0})',
  '서버 오류가 발생했습니다.': 'A server error occurred.',
  '빈 파일입니다': 'The file is empty',
  '파일이 너무 큽니다 (최대 {0}MB)': 'The file is too large (max {0} MB)',
  'PDF, PNG, JPEG 파일만 올릴 수 있습니다': 'Only PDF, PNG and JPEG files can be uploaded',
  파일: 'File',
  '파일 내용': 'File content',
  '파일이 없습니다': 'No file was uploaded',
  '링크가 만료되었거나 올바르지 않습니다. 화면에서 다시 열어 주세요.':
    'This link has expired or is invalid. Open it again from the screen.',

  // Passwords and portal sign-in
  '비밀번호는 {0}자 이상이어야 합니다.': 'The password must be at least {0} characters long.',
  '비밀번호는 128자 이하여야 합니다.': 'The password must be at most 128 characters long.',
  '영문 대문자, 소문자, 숫자, 특수문자 중 3종류 이상을 포함해야 합니다.':
    'The password must contain at least three of: uppercase letters, lowercase letters, digits and special characters.',
  '같은 문자를 4번 이상 연속으로 사용할 수 없습니다.':
    'The same character cannot be used four or more times in a row.',
  '비밀번호에 로그인 ID를 포함할 수 없습니다.': 'The password cannot contain the login ID.',
  '로그인 정보가 없습니다.': 'No sign-in details found.',
  '포털 계정이 없습니다.': 'There is no portal account.',
  '현재 비밀번호가 올바르지 않습니다.': 'The current password is incorrect.',
  '최근 {0}회 이내에 사용한 비밀번호는 다시 쓸 수 없습니다.':
    'You cannot reuse any of your last {0} passwords.',
  '이미 사용 중인 로그인 ID입니다: {0}': 'This login ID is already in use: {0}',
  '사용자를 찾을 수 없습니다: {0}': 'User not found: {0}',
  '6자리 숫자를 입력하세요': 'Enter a 6-digit code',
  '아이디 또는 비밀번호가 올바르지 않습니다.': 'The ID or password is incorrect.',
  '사용이 중지된 계정입니다. 담당 구매 부서에 문의하세요.':
    'This account has been disabled. Contact your purchasing department.',
  '포털 사용 권한이 없습니다. 담당 구매 부서에 문의하세요.':
    'You do not have access to the portal. Contact your purchasing department.',
  '로그인 세션이 만료되었습니다. 처음부터 다시 로그인하세요.':
    'Your sign-in session has expired. Sign in again from the start.',
  '잘못된 로그인 단계입니다. 처음부터 다시 로그인하세요.':
    'Invalid sign-in step. Sign in again from the start.',
  '인증 코드가 올바르지 않습니다.': 'The verification code is incorrect.',
  '시도 횟수를 초과했습니다. 처음부터 다시 로그인하세요.': 'Too many attempts. Sign in again from the start.',
  '로그인 실패가 반복되어 계정이 잠겼습니다. {0}분 후 다시 시도하거나 담당 구매 부서에 잠금 해제를 요청하세요.':
    'Your account has been locked after repeated failed sign-ins. Try again in {0} minutes or ask your purchasing department to unlock it.',
  '포털 로그인': 'Portal sign-in',
  '포털 로그인 실패': 'Portal sign-in failed',
  '포털 로그인 거부': 'Portal sign-in denied',
  '포털 OTP 실패로 잠김': 'Portal account locked after failed OTP attempts',
  '포털 OTP 불일치': 'Portal OTP mismatch',
  '포털 비밀번호 변경 (최초/재설정)': 'Portal password changed (first sign-in/reset)',
  '포털 비밀번호 변경': 'Portal password changed',
  '포털 OTP 등록': 'Portal OTP enrolled',
  '{0} 로그아웃': '{0} sign-out',
  '{0} 로그인 거부': '{0} sign-in denied',
  '{0} 로그인': '{0} sign-in',

  // Personal access tokens
  '이름을 입력하세요': 'Enter a name',
  '기본 유효기간은 최대 유효기간보다 길 수 없습니다':
    'The default validity period cannot be longer than the maximum validity period',
  'PAT 정책 변경 (사용 허용, 최대 {0}일)': 'PAT policy changed (enabled, max {0} days)',
  'PAT 정책 변경 (사용 중지, 최대 {0}일)': 'PAT policy changed (disabled, max {0} days)',
  '관리자가 개인 액세스 토큰 발급을 중지했습니다':
    'An administrator has disabled issuing personal access tokens',
  '유효기간은 최대 {0}일까지 정할 수 있습니다': 'The validity period can be at most {0} days',
  '개인 액세스 토큰을 발급할 권한이 없습니다 (mcp:pat)':
    'You do not have permission to create personal access tokens (mcp:pat)',
  '사용 중인 토큰이 {0}개입니다. 쓰지 않는 토큰을 폐기한 뒤 발급하세요':
    'You already have {0} active tokens. Revoke tokens you no longer use, then create a new one',
  '개인 액세스 토큰 발급: {0} ({1}일)': 'Personal access token created: {0} ({1} days)',
  토큰: 'Token',
  '개인 액세스 토큰 폐기: {0}': 'Personal access token revoked: {0}',
  '개인 액세스 토큰 폐기: {0} (관리자)': 'Personal access token revoked: {0} (by administrator)',

  // Admin console API
  '영문/숫자/._@+- 만 사용할 수 있습니다': 'Only letters, digits and ._@+- are allowed',
  '영문 소문자/숫자/밑줄': 'Lowercase letters, digits and underscores only',
  '알 수 없는 권한이 포함되어 있습니다': 'Contains an unknown permission',
  '관리자 권한이 없습니다': 'You do not have administrator permissions',
  '협력사 사용자는 소속 협력사를 지정해야 합니다.': 'A supplier user must be assigned to a supplier.',
  '사용자 등록: {0} <{1}>': 'User created: {0} <{1}>',
  '이미 등록된 이메일입니다.': 'This email is already registered.',
  '자기 자신은 비활성화할 수 없습니다.': 'You cannot disable your own account.',
  '사용자 수정: {0}': 'User updated: {0}',
  '포털 임시 비밀번호 발급: {0}': 'Portal temporary password issued: {0}',
  'IdP 관리 연동이 설정되지 않았습니다. IdP에서 직접 재설정하세요.':
    'IdP administration is not configured. Reset the password in the IdP directly.',
  '임시 비밀번호 발급: {0}': 'Temporary password issued: {0}',
  '포털 OTP 초기화: {0}': 'Portal OTP reset: {0}',
  '포털 계정 잠금 해제: {0}': 'Portal account unlocked: {0}',
  '역할 생성: {0}': 'Role created: {0}',
  '이미 존재하는 역할 코드입니다.': 'This role code already exists.',
  '역할 수정: {0}': 'Role updated: {0}',
  'MCP 도구 활성화: {0}': 'MCP tool enabled: {0}',
  'MCP 도구 비활성화: {0}': 'MCP tool disabled: {0}',
  '초기 관리자 등록: {0}': 'Initial administrator created: {0}',

  // Reference data seeded by bootstrap.ts (shown with tr())
  '대한민국 원': 'South Korean won',
  '미국 달러': 'US dollar',
  유로: 'Euro',
  '일본 엔': 'Japanese yen',
  '중국 위안': 'Chinese yuan',
  개: 'Each',
  세트: 'Set',
  박스: 'Box',
  롤: 'Roll',
  장: 'Sheet',
  킬로그램: 'Kilogram',
  그램: 'Gram',
  톤: 'Ton',
  미터: 'Meter',
  밀리미터: 'Millimeter',
  제곱미터: 'Square meter',
  리터: 'Liter',
  시간: 'Hour',
  '월말 마감 30일': 'Net 30 (end of month)',
  '월말 마감 60일': 'Net 60 (end of month)',
  '현금 즉시': 'Cash on delivery',
  철강: 'Steel',
  비철금속: 'Non-ferrous metals',
  '수지/플라스틱': 'Resins/plastics',
  '기구/가공품': 'Mechanical/machined parts',
  사출품: 'Injection-molded parts',
  '전장/전자부품': 'Electrical/electronic components',
  체결부품: 'Fasteners',
  '외주가공/용역': 'Outsourced processing/services',
  '도금/표면처리': 'Plating/surface treatment',
  열처리: 'Heat treatment',
  'MRO/소모품': 'MRO/consumables',
  포장재: 'Packaging materials',
  '이미 인증 앱이 등록되어 있습니다.': 'An authenticator app is already set up.',
  '등록 시간이 지났습니다. 처음부터 다시 등록하세요.': 'The setup timed out. Please start again.',
  '이 포털은 2단계 인증이 필수라 해제할 수 없습니다.':
    'Two-factor authentication is required on this portal and cannot be turned off.',
  '인증 실패가 반복되어 계정이 잠겼습니다. 잠시 후 다시 시도하세요.':
    'Your account was locked after repeated failed attempts. Please try again later.',
  '포털 OTP 해제': 'Portal OTP turned off',
  '{0} OTP 등록': '{0} OTP set up',
};

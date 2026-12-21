import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the imports view. */
export const en: Catalog = {
  '{0} 엑셀 일괄 등록': '{0} Excel bulk import',
  '양식을 내려받아 채운 뒤 올리면, 등록 전에 행별 검증 결과를 보여 드립니다.':
    "Download the template, fill it in and upload it; you'll see the validation result for each row before anything is imported.",
  '양식 다운로드 (.xlsx)': 'Download template (.xlsx)',
  '최근 이력': 'Recent imports',
  'BOM의 모품목·구성품은 먼저 품목으로 등록되어 있어야 합니다. 같은 모품목·리비전의 행이 하나의 BOM이 됩니다.':
    'BOM parent items and components must already exist as items. Rows with the same parent item and revision form one BOM.',
  '열 안내': 'Columns',
  열: 'Column',
  설명: 'Description',
  '파일 올려 검증': 'Upload and validate',
  '파일은 {0}MB까지 올릴 수 있습니다.': 'Files can be up to {0} MB.',
  '사용자가 {0} 파일 "{1}"을(를) 올려 검증했습니다 ({2}, batchId={3}): ':
    'The user uploaded and validated the {0} file "{1}" ({2}, batchId={3}): ',
  '신규 {0}, 수정 {1}, 건너뜀 {2}, 오류 {3}.': '{0} new, {1} updates, {2} skipped, {3} errors.',
  '{0} 파일 올리기': 'Upload {0} file',
  'xlsx 또는 csv(UTF-8/한글 Excel CSV), 최대 {0}MB · 2,000행. 여기로 끌어다 놓아도 됩니다.':
    'xlsx or csv (UTF-8 / Korean Excel CSV), up to {0} MB · 2,000 rows. You can also drag and drop it here.',
  '일괄 등록 파일': 'Import file',
  '검증 중…': 'Validating…',
  '선택한 파일: {0} ({1}KB)': 'Selected file: {0} ({1} KB)',
  '파일을 읽지 못했습니다.': 'Could not read the file.',
  '반영했습니다: 신규 {0}, 수정 {1}{2}': 'Imported: {0} new, {1} updated{2}',
  ', 실패 {0}': ', {0} failed',
  '사용자가 {0}({1})를 반영했습니다: 신규 {2}, 수정 {3}, ':
    'The user imported {0} ({1}): {2} new, {3} updated, ',
  '건너뜀 {0}, 실패 {1}, 오류로 제외 {2}.': '{0} skipped, {1} failed, {2} excluded due to errors.',
  '반영 직전 다시 검증한 결과 오류가 있어 반영하지 않았습니다. 결과를 확인하세요.':
    'Re-validation just before import found errors, so nothing was imported. Check the results.',
  '사용자가 일괄 등록 {0}를 반영하지 않고 취소했습니다.':
    'The user discarded bulk import {0} without importing it.',
  '{0} 일괄 등록 {1}': '{0} bulk import {1}',
  '파일 {0}': 'File {0}',
  '대화에서 전달된 표{0}': 'Table from the conversation{0}',
  '{0}행': '{0} rows',
  '필수 열이 없습니다: {0}': 'Required columns missing: {0}',
  '인식하지 못한 열은 무시했습니다: {0}': 'Unrecognized columns were ignored: {0}',
  '반영 결과': 'Import result',
  실패: 'Failed',
  '오류로 제외': 'Excluded (errors)',
  '{0}행: {1}': 'Rows {0}: {1}',
  '검증 후 24시간이 지나 반영할 수 없습니다. 파일을 다시 올려 주세요.':
    'More than 24 hours have passed since validation, so this can no longer be imported. Please upload the file again.',
  '{0}행을 반영할까요?': 'Import {0} rows?',
  '오류 {0}행을 제외하고 {1}행을 반영할까요?': 'Import {1} rows, excluding {0} rows with errors?',
  '반영 직전에 현재 데이터로 다시 검증합니다. 반영 내역은 감사 로그에 남습니다.':
    'The rows are re-validated against current data just before import. The import is recorded in the audit log.',
  '반영 중…': 'Importing…',
  반영: 'Import',
  돌아가기: 'Back',
  '반영 ({0}행)': 'Import ({0} rows)',
  '오류 행 제외하고 반영 ({0}행)': 'Import without error rows ({0} rows)',
  '반영할 행이 없습니다.': 'No rows to import.',
  '결과 필터': 'Result filter',
  경고: 'Warnings',
  '검증 결과 파일': 'Validation result file',
  '해당하는 행이 없습니다.': 'No matching rows.',
  결과: 'Result',
  품목코드: 'Item code',
  사업자등록번호: 'Business registration no.',
  구성품: 'Component',
  메시지: 'Message',
  '고친 파일 다시 올리기': 'Upload corrected file',
  '일괄 등록 이력': 'Bulk import history',
  '검증만 하고 반영하지 않은 배치는 24시간 동안 반영할 수 있습니다.':
    'Validated batches that were not imported can be imported within 24 hours.',
  '새로 올리기': 'New upload',
  '일괄 등록 이력이 없습니다.': 'No bulk imports yet.',
  '신규/수정/건너뜀/오류': 'New/updated/skipped/errors',
  등록자: 'Uploaded by',
  일자: 'Date',
  '전체 {0}': 'All {0}',
};

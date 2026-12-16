/** Types for scripts/i18n.mjs (used by apps/server/test/i18n.test.ts). */
export interface ScanEntry {
  id: string;
  line: number;
  reason?: string;
}
export interface ScopeIssue extends ScanEntry {
  file: string;
  translation?: string;
}
export const SCOPES: Record<string, { sources: string[]; catalogs: string[]; exclude?: string[] }>;
export function scanFile(file: string): { ids: ScanEntry[]; untranslated: ScanEntry[] };
export function loadCatalog(paths: string[]): Map<string, { value: string; file: string }>;
export function checkScope(name: string): {
  missing: ScopeIssue[];
  untranslated: ScopeIssue[];
  mismatched: ScopeIssue[];
  catalogSize: number;
};

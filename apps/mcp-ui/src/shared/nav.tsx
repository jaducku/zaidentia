import { t } from '@zaidentia/shared/i18n';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * List → detail navigation shared by every view (one view runs per frame, so one slot is enough).
 *
 * A list screen calls `rememberList(tool, query)` when it renders; a detail screen's "목록" button
 * (`BackToList`) then returns to that same list with its filters and page — the list the user came
 * from, whichever it was. A detail opened directly (by the model, or after a create) has no list
 * behind it and falls back to the record type's default list.
 */
interface ListCall {
  tool: string;
  args: Record<string, unknown>;
}

let lastList: ListCall | null = null;

/** Records the list on screen. Call it from the list screen's render. */
export function rememberList(tool: string, args: Record<string, unknown>) {
  lastList = { tool, args: { ...args } };
}

/** The list a detail returns to: the last one shown, else the given default. */
export function listToReturnTo(tool: string, args: Record<string, unknown> = {}): ListCall {
  return lastList ?? { tool, args };
}

/** Forgets the remembered list (e.g. when a view resets). */
export function forgetList() {
  lastList = null;
}

/** "목록" on a detail screen: back to the list the user came from, or to `tool`/`args`. */
export function BackToList({
  go,
  busy,
  tool,
  args = {},
  label,
  className,
}: {
  go: (tool: string, args: Record<string, unknown>) => unknown;
  busy?: boolean;
  tool: string;
  args?: Record<string, unknown>;
  label?: string;
  className?: string;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      className={className}
      disabled={busy}
      onClick={() => {
        const back = listToReturnTo(tool, args);
        void go(back.tool, back.args);
      }}
    >
      <ArrowLeft />
      {label ?? t`목록`}
    </Button>
  );
}

/**
 * Opens a record that another view shows (e.g. a purchase order from a quality screen): a view
 * can only draw its own records, so it asks the assistant to open it as a new user turn.
 */
export async function openInOwnView(
  view: { ask: (text: string) => Promise<boolean>; setError: (e: string | null) => void },
  request: string,
) {
  const ok = await view.ask(request);
  if (!ok) view.setError(t`이 화면에서는 열 수 없습니다. 대화창에 “${request}”라고 요청하세요.`);
}

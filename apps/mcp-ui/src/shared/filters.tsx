import { t } from '@zaidentia/shared/i18n';
import { CirclePlus } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

export interface FilterOption {
  value: string;
  label: string;
}

/**
 * A list filter: shadcn/ui's faceted filter (a dashed outline button and a popover of check boxes).
 * Any number of options can be picked; none picked = no filter. The choice is applied when the popover
 * closes (a click outside, Escape, or "적용하기"), so ticking several boxes runs one search, not one per box.
 *
 * Every list filters with these (ADR-0030).
 */
export function MultiSelect({
  label,
  options,
  selected,
  onChange,
  disabled,
  allLabel,
}: {
  label: string;
  options: FilterOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  disabled?: boolean;
  /** Shown when nothing is picked (default "전체"). */
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(selected);
  const id = useId();

  const commit = () => {
    const same = draft.length === selected.length && draft.every((v) => selected.includes(v));
    if (!same) onChange(options.map((o) => o.value).filter((v) => draft.includes(v)));
  };
  const onOpenChange = (next: boolean) => {
    if (next) setDraft(selected);
    else commit();
    setOpen(next);
  };

  const shown = open ? draft : selected;
  const all = shown.length === 0 || shown.length === options.length;
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-filter={label}
          data-active={all ? undefined : 'true'}
          className={cn('h-8 max-w-full border-dashed', !all && 'border-solid')}
        >
          <CirclePlus className="text-muted-foreground" />
          {label}
          <Separator orientation="vertical" className="mx-0.5 h-4" />
          {all ? (
            <span className="text-muted-foreground font-normal">{allLabel ?? t`전체`}</span>
          ) : shown.length > 2 ? (
            <Badge variant="secondary" className="rounded-sm px-1 font-normal">
              {t`${shown.length}개 선택`}
            </Badge>
          ) : (
            shown.map((v) => (
              <Badge key={v} variant="secondary" className="max-w-40 truncate rounded-sm px-1 font-normal">
                {labelOf(v)}
              </Badge>
            ))
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0" aria-label={label}>
        <fieldset aria-label={label} className="m-0 max-h-72 min-w-0 overflow-y-auto border-0 p-1">
          {options.map((o) => {
            const checked = draft.includes(o.value);
            const boxId = `${id}-${o.value}`;
            return (
              <label
                key={o.value}
                htmlFor={boxId}
                className="hover:bg-accent hover:text-accent-foreground flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm select-none"
              >
                <Checkbox
                  id={boxId}
                  checked={checked}
                  onCheckedChange={(c) =>
                    setDraft((d) => (c === true ? [...d, o.value] : d.filter((v) => v !== o.value)))
                  }
                />
                <span className={cn('truncate', checked && 'font-medium')}>{o.label}</span>
              </label>
            );
          })}
        </fieldset>
        <Separator />
        <div className="flex items-center justify-between gap-2 p-1">
          <Button variant="ghost" size="sm" disabled={draft.length === 0} onClick={() => setDraft([])}>
            {t`모두 해제`}
          </Button>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            {t`적용하기`}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A row of filters above a list (filters, search box, dates). */
export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="filterbar flex flex-wrap items-center gap-2">{children}</div>;
}

/** The search box at the start of a filter row: shadcn/ui's Input and a "검색" button. */
export function SearchBox({
  value,
  onChange,
  onSearch,
  placeholder,
  busy,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  onSearch: (value: string) => void;
  placeholder?: string;
  busy?: boolean;
  /** Accessible name of the field (default "검색어"). */
  label?: string;
}) {
  return (
    <form
      className="flex min-w-56 flex-[1_1_16rem] gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(value.trim());
      }}
    >
      <Input
        className="h-8"
        value={value}
        placeholder={placeholder}
        aria-label={label ?? t`검색어`}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button type="submit" variant="outline" size="sm" disabled={busy}>
        {t`검색`}
      </Button>
    </form>
  );
}

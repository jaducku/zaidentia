import { localized, t, tx } from '@zaidentia/shared/i18n';
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useSrmView } from '../shared/bridge.js';
import { Loading, Notice, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Check, X } from 'lucide-react';
import { Badge as UiBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

/** JSON Schema subset produced by `z.toJSONSchema(..., { io: 'input' })`. */
interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  anyOf?: Schema[];
  enum?: Array<string | number>;
  format?: string;
  description?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  minItems?: number;
  additionalProperties?: Schema | boolean;
}
interface PickerSpec {
  tool: string;
  query?: string;
  value: 'id' | 'code';
}
interface FormLoader {
  field: string;
  tool: string;
  arg: string;
}
interface FormMeta {
  description?: string;
  schema?: Schema;
  labels?: Record<string, string>;
  topLabels?: Record<string, string>;
  pickers?: Record<string, PickerSpec>;
  loader?: FormLoader;
}
interface FormData extends Record<string, unknown> {
  kind: 'tool_form';
  tool: string;
  title: string;
  prefill: Record<string, unknown>;
}
type Values = Record<string, unknown>;
type Call = <R = Record<string, unknown>>(tool: string, args: Record<string, unknown>) => Promise<R>;

/** Korean labels for enum values whose schema description does not spell them out. */
const ENUM_LABELS: Record<string, string> = localized({
  raw: '원자재',
  component: '부품',
  semi: '반제품',
  finished: '완제품',
  service: '서비스',
  mro: 'MRO',
  manufacturing: '생산 BOM',
  engineering: '설계 BOM',
  general: '일반',
  term: '기간',
  order: '발주',
  payment: '대금 지급',
  quality: '품질',
  liability: '책임',
  ip: '지식재산',
  confidentiality: '비밀유지',
  compliance: '법규 준수',
  dispute: '분쟁 해결',
  other: '기타',
  master: '기본 거래 계약',
  nda: '비밀유지 계약',
  price: '단가 계약',
  consignment: '위탁(사급) 계약',
  minor: '경미',
  major: '중대',
  critical: '치명',
  aql: 'AQL 샘플링',
  fixed: '고정 샘플',
  full: '전수 검사',
  skip: '검사 생략',
  measure: '측정',
  attribute: '합/불',
  process: '공정',
  customer: '고객',
  dimension: '치수',
  appearance: '외관',
  function: '기능',
  material: '재질',
  packaging: '포장',
  labeling: '라벨',
  documentation: '문서',
  new_part: '신규 부품',
  engineering_change: '설계 변경',
  tooling: '금형·치공구',
  supplier_change: '협력사 변경',
  process_change: '공정 변경',
  financial: '재무',
  delivery: '납기',
  disaster: '재해',
  geopolitical: '지정학',
  labor: '노무',
  cyber: '사이버',
  open: '진행중',
  monitoring: '모니터링',
  environment: '환경',
  social: '사회',
  governance: '지배구조',
  yes_no: '예/아니오',
  choice: '선택형',
  number: '숫자',
  text: '서술형',
  none: '없음',
  optional: '선택',
  on_yes: '예일 때 필수',
  required: '필수',
});
/** Field-specific overrides where the same value means something else. */
const FIELD_ENUM_LABELS: Record<string, Record<string, string>> = {
  category: localized({ material: '재료비', process: '가공비' }),
  source: localized({ process: '공정', customer: '고객' }),
};

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function enumLabel(field: string, value: string, description?: string) {
  if (description) {
    const m = description.match(
      new RegExp(`(?:^|[\\s,(:])${escapeRe(value)}(?:\\s*[=:]\\s*|\\s+|\\()([^,;()\\n]+)`),
    );
    const hit = m?.[1]?.trim();
    if (hit && !/^[a-z_]+$/.test(hit)) return hit.replace(/\)$/, '');
  }
  return FIELD_ENUM_LABELS[field]?.[value] ?? ENUM_LABELS[value] ?? value;
}

/** The SDK validates arguments before our handler and reports in English; keep the field detail. */
function koreanError(message: string) {
  return message.replace(/^Input validation error: Invalid arguments for tool \S+:\s*/, t`입력값 오류 - `);
}

/** Strips `null` from `anyOf` and returns the remaining schema. */
function core(s: Schema): Schema {
  if (s.anyOf) {
    const rest = s.anyOf.filter((x) => x.type !== 'null');
    const first = rest.length === 1 ? rest[0]! : (rest.find((x) => x.type === 'string') ?? rest[0] ?? {});
    return { ...first, description: first.description ?? s.description, default: s.default ?? first.default };
  }
  if (Array.isArray(s.type)) return { ...s, type: s.type.find((x) => x !== 'null') };
  return s;
}
function isWide(s: Schema) {
  const c = core(s);
  if (c.type === 'array' || c.type === 'object' || !c.type) return true;
  return c.type === 'string' && (c.maxLength ?? 0) > 300 && !c.enum && !c.format;
}

/** Drops empty strings, undefined and empty objects so optional fields stay unset. */
function clean(v: unknown): unknown {
  if (v === '' || v === undefined || v === null) return undefined;
  if (Array.isArray(v)) return v.map(clean).filter((x) => x !== undefined);
  if (typeof v === 'object') {
    const out: Values = {};
    for (const [k, x] of Object.entries(v as Values)) {
      const c = clean(x);
      if (c !== undefined) out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return v;
}

function toLocalInput(iso: unknown) {
  if (typeof iso !== 'string' || !iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** First array of records (objects with id or code) anywhere in a tool result. */
function findRecords(data: unknown): Values[] {
  const queue: unknown[] = [data];
  while (queue.length) {
    const cur = queue.shift();
    if (Array.isArray(cur)) {
      if (cur.length && cur.every((x) => x && typeof x === 'object' && ('id' in x || 'code' in x)))
        return cur as Values[];
      continue;
    }
    if (cur && typeof cur === 'object') queue.push(...Object.values(cur as Values));
  }
  return [];
}
function recordLabel(r: Values) {
  const sub = r.supplier as Values | undefined;
  const name = r.name ?? r.title ?? r.companyName ?? r.label;
  return [r.code, name, sub && typeof sub === 'object' ? sub.name : undefined]
    .filter((x) => typeof x === 'string' && x)
    .join(' · ');
}

interface Ctx {
  labels: Record<string, string>;
  topLabels: Record<string, string>;
  pickers: Record<string, PickerSpec>;
  call: Call;
  known: Map<string, string>;
}

function Picker({
  name,
  spec,
  value,
  multiple,
  onChange,
  ctx,
}: {
  name: string;
  spec: PickerSpec;
  value: unknown;
  multiple: boolean;
  onChange: (v: unknown) => void;
  ctx: Ctx;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<Values[]>([]);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const anchor = useRef<HTMLDivElement>(null);
  const selected = multiple ? ((value as string[] | undefined) ?? []) : value ? [String(value)] : [];

  const search = useCallback(
    async (q: string) => {
      const n = ++seq.current;
      setBusy(true);
      try {
        const res = await ctx.call(spec.tool, spec.query && q ? { [spec.query]: q } : {});
        if (n !== seq.current) return;
        let recs = findRecords(res);
        if (!spec.query && q) {
          const needle = q.toLowerCase();
          recs = recs.filter((r) => recordLabel(r).toLowerCase().includes(needle));
        }
        for (const r of recs) {
          const v = r[spec.value];
          if (typeof v === 'string') ctx.known.set(v, recordLabel(r));
        }
        setOptions(recs.slice(0, 8));
      } catch {
        if (n === seq.current) setFailed(true);
      } finally {
        if (n === seq.current) setBusy(false);
      }
    },
    [ctx, spec],
  );

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => void search(text), 250);
    return () => clearTimeout(timer);
  }, [open, text, search]);

  if (failed) {
    // The lookup tool is not available to this user: fall back to typing the id/code.
    return multiple ? (
      <Input
        className="h-8"
        aria-label={name}
        placeholder={spec.value === 'code' ? t`코드를 쉼표로 구분해 입력` : t`ID를 쉼표로 구분해 입력`}
        value={selected.join(', ')}
        onChange={(e) =>
          onChange(
            e.target.value
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean),
          )
        }
      />
    ) : (
      <Input
        className="h-8"
        aria-label={name}
        placeholder={spec.value === 'code' ? t`코드 입력` : t`ID 입력`}
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  const pick = (r: Values) => {
    const v = r[spec.value];
    if (typeof v !== 'string') return;
    if (multiple) onChange(selected.includes(v) ? selected : [...selected, v]);
    else onChange(v);
    setText('');
    setOpen(false);
  };

  const showInput = multiple || selected.length === 0;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((v) => (
            <UiBadge key={v} variant="secondary" className="h-7 gap-1 pr-0.5 pl-2 text-sm font-normal">
              {ctx.known.get(v) ?? <span className="mono">{v}</span>}
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6 rounded-sm"
                aria-label={t`선택 해제`}
                onClick={() => onChange(multiple ? selected.filter((x) => x !== v) : undefined)}
              >
                <X />
              </Button>
            </UiBadge>
          ))}
        </div>
      )}
      {showInput && (
        <Popover open={open} onOpenChange={(o) => !o && setOpen(false)}>
          <PopoverAnchor asChild>
            <div ref={anchor}>
              <Input
                className="h-8"
                aria-label={name}
                aria-expanded={open}
                aria-autocomplete="list"
                role="combobox"
                placeholder={t`검색해서 선택`}
                value={text}
                onFocus={() => setOpen(true)}
                onBlur={() => setTimeout(() => setOpen(false), 150)}
                onChange={(e) => {
                  setText(e.target.value);
                  setOpen(true);
                }}
              />
            </div>
          </PopoverAnchor>
          <PopoverContent
            align="start"
            role="listbox"
            className="flex max-h-64 w-(--radix-popover-trigger-width) min-w-56 flex-col overflow-y-auto p-1"
            // Focus stays in the search box while the list is open.
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => {
              if (anchor.current?.contains(e.target as Node)) e.preventDefault();
            }}
          >
            {busy && options.length === 0 && (
              <div className="text-muted-foreground px-2 py-1.5 text-xs">{t`검색 중…`}</div>
            )}
            {!busy && options.length === 0 && (
              <div className="text-muted-foreground px-2 py-1.5 text-xs">{t`결과가 없습니다.`}</div>
            )}
            {options.map((r) => (
              <Button
                variant="ghost"
                size="sm"
                className="aria-selected:bg-accent h-auto w-full justify-start py-1.5 text-left font-normal whitespace-normal"
                role="option"
                aria-selected={selected.includes(String(r[spec.value]))}
                key={String(r.id ?? r.code)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
              >
                {recordLabel(r) || String(r[spec.value])}
              </Button>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

function Control({
  name,
  schema,
  value,
  required,
  onChange,
  ctx,
}: {
  name: string;
  schema: Schema;
  value: unknown;
  required: boolean;
  onChange: (v: unknown) => void;
  ctx: Ctx;
}) {
  const s = core(schema);
  const picker = ctx.pickers[name];
  const label = ctx.labels[name] ?? name;

  if (picker && (s.type === 'string' || (s.type === 'array' && core(s.items ?? {}).type === 'string')))
    return (
      <Picker
        name={label}
        spec={picker}
        value={value}
        multiple={s.type === 'array'}
        onChange={onChange}
        ctx={ctx}
      />
    );

  if (s.enum) {
    return (
      <NativeSelect
        className="w-auto [&>select]:h-8"
        aria-label={label}
        value={value === undefined ? '' : String(value)}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
      >
        {(!required || value === undefined) && (
          <option value="">
            {s.default !== undefined
              ? t`기본값 (${enumLabel(name, String(s.default), s.description)})`
              : tx('choose')`선택`}
          </option>
        )}
        {s.enum.map((v) => (
          <option key={String(v)} value={String(v)}>
            {enumLabel(name, String(v), s.description)}
          </option>
        ))}
      </NativeSelect>
    );
  }

  switch (s.type) {
    case 'boolean': {
      if (!required && s.default === undefined)
        // No default in the schema: the server decides when left unset, so offer that explicitly.
        return (
          <NativeSelect
            className="w-auto [&>select]:h-8"
            aria-label={label}
            value={value === undefined ? '' : String(value)}
            onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}
          >
            <option value="">{t`기본값`}</option>
            <option value="true">{t`예`}</option>
            <option value="false">{t`아니오`}</option>
          </NativeSelect>
        );
      const checked = (value ?? s.default ?? false) as boolean;
      return (
        <Label className="h-8 w-fit cursor-pointer font-normal">
          <Checkbox aria-label={label} checked={checked} onCheckedChange={(c) => onChange(c === true)} />
          <span>{checked ? t`예` : t`아니오`}</span>
        </Label>
      );
    }
    case 'number':
    case 'integer':
      return (
        <Input
          className="h-8"
          type="number"
          aria-label={label}
          step={s.type === 'integer' ? 1 : 'any'}
          min={s.minimum}
          max={s.maximum}
          placeholder={s.default !== undefined ? t`기본값 ${s.default}` : undefined}
          value={value === undefined ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        />
      );
    case 'array': {
      const items = core(s.items ?? {});
      const arr = (value as unknown[] | undefined) ?? [];
      if (items.enum) {
        return (
          <fieldset className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0" aria-label={label}>
            {items.enum.map((v) => {
              const on = arr.includes(v);
              return (
                <Button
                  key={String(v)}
                  variant={on ? 'secondary' : 'outline'}
                  size="xs"
                  className={on ? 'border-primary/40 border' : undefined}
                  aria-pressed={on}
                  onClick={() => onChange(on ? arr.filter((x) => x !== v) : [...arr, v])}
                >
                  {on && <Check />}
                  {enumLabel(name, String(v), items.description ?? s.description)}
                </Button>
              );
            })}
          </fieldset>
        );
      }
      if (items.type === 'object' && items.properties)
        return <Rows name={name} schema={items} rows={arr as Values[]} onChange={onChange} ctx={ctx} />;
      if (items.type === 'number' || items.type === 'integer' || items.type === 'string')
        return (
          <Input
            className="h-8"
            aria-label={label}
            placeholder={t`쉼표로 구분해 입력`}
            value={arr.join(', ')}
            onChange={(e) => {
              const parts = e.target.value
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean);
              onChange(items.type === 'string' ? parts : parts.map(Number));
            }}
          />
        );
      return <JsonInput label={label} value={value} onChange={onChange} />;
    }
    case 'object':
      if (s.properties) {
        // An optional group stays unset until the user chooses to fill it in.
        if (!required && value === undefined)
          return (
            <div>
              <Button variant="outline" size="sm" onClick={() => onChange({})}>
                {t`+ ${label} 입력`}
              </Button>
            </div>
          );
        return (
          <div className="bg-muted/40 rounded-md border p-3">
            {!required && (
              <div className="text-muted-foreground mb-2 flex items-center justify-between text-xs font-semibold">
                <span />
                <Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>
                  {t`사용 안 함`}
                </Button>
              </div>
            )}
            <Fields
              schema={s}
              values={(value as Values) ?? {}}
              onChange={(v) => onChange(v)}
              ctx={ctx}
              parent={name}
              nested
            />
          </div>
        );
      }
      return <JsonInput label={label} value={value} onChange={onChange} />;
    case 'string': {
      const str = typeof value === 'string' ? value : '';
      if (s.format === 'date')
        return (
          <Input
            className="h-8"
            type="date"
            aria-label={label}
            value={str.slice(0, 10)}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      if (s.format === 'date-time')
        return (
          <Input
            className="h-8"
            type="datetime-local"
            aria-label={label}
            value={toLocalInput(value)}
            onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : undefined)}
          />
        );
      if ((s.maxLength ?? 0) > 300)
        return (
          <Textarea
            aria-label={label}
            rows={(s.maxLength ?? 0) > 2000 ? 6 : 3}
            value={str}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      return (
        <Input
          className="h-8"
          type={s.format === 'email' ? 'email' : s.format === 'uri' ? 'url' : 'text'}
          aria-label={label}
          maxLength={s.maxLength}
          placeholder={typeof s.default === 'string' ? t`기본값 ${s.default}` : undefined}
          value={str}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    }
    default:
      return <JsonInput label={label} value={value} onChange={onChange} />;
  }
}

/** Free-form JSON for records and other shapes a form cannot express. */
function JsonInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const [text, setText] = useState(value === undefined ? '' : JSON.stringify(value, null, 2));
  const [bad, setBad] = useState(false);
  return (
    <>
      <Textarea
        className="mono"
        aria-label={label}
        rows={3}
        placeholder={t`JSON 예: {"키": "값"}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value.trim()) {
            setBad(false);
            onChange(undefined);
            return;
          }
          try {
            onChange(JSON.parse(e.target.value));
            setBad(false);
          } catch {
            setBad(true);
          }
        }}
      />
      {bad && <span className="warn-text">{t`JSON 형식이 올바르지 않습니다.`}</span>}
    </>
  );
}

function Rows({
  name,
  schema,
  rows,
  onChange,
  ctx,
}: {
  name: string;
  schema: Schema;
  rows: Values[];
  onChange: (v: unknown) => void;
  ctx: Ctx;
}) {
  return (
    <div className="rows">
      {rows.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity until saved.
        <div className="bg-muted/40 self-stretch rounded-md border p-3" key={i}>
          <div className="text-muted-foreground mb-2 flex items-center justify-between text-xs font-semibold">
            <span>
              {ctx.labels[name] ?? name} {i + 1}
            </span>
            <Button variant="ghost" size="sm" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              {t`삭제`}
            </Button>
          </div>
          <Fields
            schema={schema}
            values={row}
            onChange={(v) => onChange(rows.map((r, j) => (j === i ? v : r)))}
            ctx={ctx}
            parent={name}
            nested
          />
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => onChange([...rows, {}])}>
        {t`+ ${(ctx.labels[name] ?? name).replace(/^(추가할|수정할) /, '') /* i18n-ignore: prefix of Korean server labels */} 추가`}
      </Button>
    </div>
  );
}

function FieldBox({
  name,
  schema,
  required,
  value,
  onChange,
  ctx,
}: {
  name: string;
  schema: Schema;
  required: boolean;
  value: unknown;
  onChange: (v: unknown) => void;
  ctx: Ctx;
}) {
  const help = core(schema).description ?? schema.description;
  const label = ctx.labels[name] ?? name;
  return (
    <div className={`form-field${isWide(schema) ? ' wide' : ''}`}>
      <span className="form-label">
        {label}
        {required && (
          <span className="req" title={t`필수`}>
            *<span className="sr-only">{t`(필수)`}</span>
          </span>
        )}
      </span>
      <Control name={name} schema={schema} value={value} required={required} onChange={onChange} ctx={ctx} />
      {help && help !== label && <span className="help">{help}</span>}
    </div>
  );
}

function Fields({
  schema,
  values,
  onChange,
  ctx,
  nested,
  only,
  parent,
}: {
  schema: Schema;
  values: Values;
  onChange: (v: Values) => void;
  ctx: Ctx;
  nested?: boolean;
  only?: string[];
  parent?: string;
}) {
  // Top-level fields may carry a per-tool label; nested ones a `parent.field` label.
  const labelFor = (k: string) => (nested ? ctx.labels[`${parent}.${k}`] : ctx.topLabels[k]);
  const required = new Set(schema.required ?? []);
  const keys = only ?? Object.keys(schema.properties ?? {});
  return (
    <div className={nested ? 'form-grid nested' : 'form-grid'}>
      {keys.map((k) => (
        <FieldBox
          key={k}
          name={k}
          schema={schema.properties![k]!}
          required={required.has(k)}
          value={values[k]}
          onChange={(v) => onChange({ ...values, [k]: v })}
          ctx={labelFor(k) ? { ...ctx, labels: { ...ctx.labels, [k]: labelFor(k)! } } : ctx}
        />
      ))}
    </div>
  );
}

/** Copies scalar values from a get-tool result into matching top-level form fields. */
function loadedValues(schema: Schema, result: unknown, skip: string): Values {
  const sources: Values[] = [];
  if (result && typeof result === 'object') {
    sources.push(result as Values);
    for (const v of Object.values(result as Values))
      if (v && typeof v === 'object' && !Array.isArray(v)) sources.push(v as Values);
  }
  const out: Values = {};
  for (const [k, raw] of Object.entries(schema.properties ?? {})) {
    if (k === skip) continue;
    const s = core(raw);
    for (const src of sources) {
      const v = src[k];
      if (v === undefined || v === null || typeof v === 'object') continue;
      if (s.enum && !s.enum.includes(v as string)) break;
      if (
        (s.type === 'number' || s.type === 'integer') &&
        typeof v === 'string' &&
        v.trim() !== '' &&
        !Number.isNaN(Number(v))
      ) {
        out[k] = Number(v);
      } else if (
        s.type === typeof v ||
        ((s.type === 'integer' || s.type === 'number') && typeof v === 'number')
      ) {
        out[k] = s.format === 'date' && typeof v === 'string' ? v.slice(0, 10) : v;
      }
      break;
    }
  }
  return out;
}

function FormView() {
  const view = useSrmView<FormData>('forms');
  const { data, viewOnly, call, callWithMeta, informModel } = view;
  const [meta, setMeta] = useState<FormMeta | null>(null);
  const [values, setValues] = useState<Values>({});
  const [base, setBase] = useState<Values>({});
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'success' | 'info'; text: string } | null>(null);
  const known = useRef(new Map<string, string>()).current;

  // The schema travels in `_meta.viewOnly`; hosts that drop `_meta` get it by asking again.
  useEffect(() => {
    if (!data) return;
    setValues({ ...data.prefill });
    setTouched(new Set(Object.keys(data.prefill)));
    if ((viewOnly as FormMeta | null)?.schema) {
      setMeta(viewOnly as FormMeta);
      return;
    }
    callWithMeta<FormData, FormMeta>('form_open', { tool: data.tool })
      .then((r) => setMeta(r.viewOnly))
      .catch((e: Error) => setNotice({ tone: 'error', text: e.message }));
  }, [data, viewOnly, callWithMeta]);

  const ctx = useMemo<Ctx>(
    () => ({
      labels: meta?.labels ?? {},
      topLabels: meta?.topLabels ?? {},
      pickers: meta?.pickers ?? {},
      call: call as Call,
      known,
    }),
    [meta, call, known],
  );

  const schema = meta?.schema;
  const loader = meta?.loader;
  const { requiredKeys, optionalKeys } = useMemo(() => {
    const keys = Object.keys(schema?.properties ?? {});
    const req = new Set(schema?.required ?? []);
    const first = (k: string) => (loader?.field === k ? 0 : 1);
    const sorted = [...keys].sort((a, b) => first(a) - first(b));
    return {
      requiredKeys: sorted.filter((k) => req.has(k) || k === loader?.field),
      optionalKeys: sorted.filter((k) => !req.has(k) && k !== loader?.field),
    };
  }, [schema, loader]);

  const change = async (next: Values) => {
    const changed = Object.keys(next).filter((k) => next[k] !== values[k]);
    setValues(next);
    setTouched((prev) => new Set([...prev, ...changed]));
    setNotice(null);
    if (loader && schema && changed.includes(loader.field) && typeof next[loader.field] === 'string') {
      try {
        const res = await call(loader.tool, { [loader.arg]: next[loader.field] });
        const loaded = loadedValues(schema, res, loader.field);
        setBase(loaded);
        setValues({
          ...loaded,
          ...Object.fromEntries([...touched].map((k) => [k, next[k]])),
          [loader.field]: next[loader.field],
        });
        setNotice({ tone: 'info', text: t`현재 값을 불러왔습니다. 바꿀 항목만 수정하세요.` });
      } catch (e) {
        setNotice({ tone: 'error', text: (e as Error).message });
      }
    }
  };

  const submit = async () => {
    if (!data) return;
    const payload: Values = {};
    for (const [k, v] of Object.entries(values)) {
      // Values loaded from the record are the baseline: send them only if the user changed them.
      if (!touched.has(k) && k in base) continue;
      if (k in base && v === base[k] && k !== loader?.field) continue;
      const c = clean(v);
      if (c !== undefined) payload[k] = c;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await callWithMeta(data.tool, payload);
      setNotice({ tone: 'success', text: res.text || t`저장했습니다.` });
      void informModel(t`사용자가 '${data.title}' 화면에서 저장했습니다. 결과: ${res.text}`);
    } catch (e) {
      setNotice({ tone: 'error', text: koreanError((e as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setValues({});
    setBase({});
    setTouched(new Set());
    setNotice(null);
  };

  if (view.error)
    return (
      <div className="app">
        <Notice tone="error">{view.error}</Notice>
      </div>
    );
  if (!data || !schema)
    return <div className="app">{notice ? <Notice tone="error">{notice.text}</Notice> : <Loading />}</div>;

  // i18n-ignore: regex for a sentence end in Korean descriptions
  const subtitle = meta?.description?.split(/(?<=[.다])\s/)[0];
  return (
    <form
      className="app"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="header">
        <div>
          <h1 className="title">{data.title}</h1>
          {subtitle && <p className="subtitle">{subtitle}</p>}
        </div>
      </div>
      {requiredKeys.length > 0 && (
        <Section title={t`필수 항목`}>
          <Fields
            schema={schema}
            values={values}
            onChange={(v) => void change(v)}
            ctx={ctx}
            only={requiredKeys}
          />
        </Section>
      )}
      {optionalKeys.length > 0 && (
        <Section title={t`선택 항목`}>
          <Fields
            schema={schema}
            values={values}
            onChange={(v) => void change(v)}
            ctx={ctx}
            only={optionalKeys}
          />
        </Section>
      )}
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <div className="form-actions">
        <Button variant="ghost" size="sm" onClick={reset} disabled={busy}>
          {t`초기화`}
        </Button>
        <Button size="sm" type="submit" disabled={busy}>
          {busy ? t`저장 중…` : t`저장`}
        </Button>
      </div>
    </form>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FormView />
  </StrictMode>,
);

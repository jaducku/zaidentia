import { intlLocale } from '@zaidentia/shared/i18n';
import * as React from 'react';
import * as RechartsPrimitive from 'recharts';
import { cn } from '@/lib/utils';

/** Series config: label and color per data key (shadcn/ui charts). */
export type ChartConfig = Record<string, { label: React.ReactNode; color: string }>;

const ChartContext = React.createContext<{ config: ChartConfig } | null>(null);

function useChart() {
  const ctx = React.useContext(ChartContext);
  if (!ctx) throw new Error('useChart must be used within a <ChartContainer />');
  return ctx;
}

function ChartContainer({
  config,
  className,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  config: ChartConfig;
  children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>['children'];
}) {
  const style = Object.fromEntries(
    Object.entries(config).map(([key, v]) => [`--color-${key}`, v.color]),
  ) as React.CSSProperties;
  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        style={style}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-[var(--grid)] [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border [&_.recharts-sector]:outline-hidden [&_.recharts-surface]:outline-hidden [&_.recharts-layer]:outline-hidden",
          className,
        )}
        {...props}
      >
        <RechartsPrimitive.ResponsiveContainer>{children}</RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

const ChartTooltip = RechartsPrimitive.Tooltip;

interface TooltipItem {
  dataKey?: string | number;
  name?: string | number;
  value?: number | string | null;
  color?: string;
  payload?: Record<string, unknown>;
}

function ChartTooltipContent({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
  hideZero = false,
}: {
  active?: boolean;
  payload?: TooltipItem[];
  label?: unknown;
  labelFormatter?: (label: unknown) => React.ReactNode;
  valueFormatter?: (value: number, key: string) => React.ReactNode;
  hideZero?: boolean;
}) {
  const { config } = useChart();
  if (!active || !payload?.length) return null;
  const items = payload.filter((p) => !(hideZero && !p.value));
  return (
    <div className="border-border/50 bg-background grid min-w-[9rem] gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs shadow-xl">
      <div className="font-medium">{labelFormatter ? labelFormatter(label) : String(label ?? '')}</div>
      <div className="grid gap-1">
        {items.map((item) => {
          const key = String(item.dataKey ?? item.name ?? '');
          const cfg = config[key];
          return (
            <div key={key} className="flex items-center gap-2">
              <span
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ background: item.color ?? `var(--color-${key})` }}
              />
              <span className="text-muted-foreground">{cfg?.label ?? key}</span>
              <span className="text-foreground ml-auto pl-3 font-mono font-medium tabular-nums">
                {item.value === null || item.value === undefined
                  ? '-'
                  : valueFormatter && typeof item.value === 'number'
                    ? valueFormatter(item.value, key)
                    : typeof item.value === 'number'
                      ? item.value.toLocaleString(intlLocale())
                      : item.value}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Legend rendered from the config (identity is never color alone: swatch + label). */
function ChartLegend({ keys, className }: { keys?: string[]; className?: string }) {
  const { config } = useChart();
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs', className)}>
      {(keys ?? Object.keys(config)).map((key) => (
        <div key={key} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[2px]" style={{ background: config[key]?.color }} />
          <span className="text-muted-foreground">{config[key]?.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Legend outside a ChartContainer. */
function Legend({ config, className }: { config: ChartConfig; className?: string }) {
  return (
    <ChartContext.Provider value={{ config }}>
      <ChartLegend className={className} />
    </ChartContext.Provider>
  );
}

export { ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent, Legend };

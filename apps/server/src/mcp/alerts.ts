import {
  type Db,
  type DbOrTx,
  mcpAlerts,
  roles,
  systemSettings,
  type Tx,
  userRoles,
  users,
} from '@zaidentia/db';
import { localized, t, tr } from '@zaidentia/shared/i18n';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { appendAudit } from '../platform/audit.js';
import { queueMail } from '../platform/mail.js';
import { trafficSql } from './traffic-metrics.js';

/**
 * Threshold alerts on MCP traffic (ADR-0029). The worker evaluates the rules every minute over a
 * sliding window. Crossing a threshold opens an alert and notifies every administrator with
 * `admin:mcp` (in-app, and by e-mail as their notification settings say); dropping back under
 * it resolves the alert and notifies again.
 */
export const ALERT_RULES = ['server_error_rate', 'auth_failures', 'slow_p95', 'rate_limited'] as const;
export type AlertRule = (typeof ALERT_RULES)[number];

export const alertRulesSchema = z.object({
  enabled: z.boolean(),
  windowMinutes: z.number().int().min(5).max(120),
  /** Rate and latency rules wait for this many requests in the window, so one failure is no alert. */
  minRequests: z.number().int().min(1).max(100_000),
  serverErrorRate: z.object({ enabled: z.boolean(), threshold: z.number().min(0.001).max(1) }),
  authFailures: z.object({ enabled: z.boolean(), threshold: z.number().int().min(1).max(1_000_000) }),
  slowP95: z.object({ enabled: z.boolean(), threshold: z.number().int().min(100).max(600_000) }),
  rateLimited: z.object({ enabled: z.boolean(), threshold: z.number().int().min(1).max(1_000_000) }),
});
export type AlertRules = z.infer<typeof alertRulesSchema>;

export const DEFAULT_ALERT_RULES: AlertRules = {
  enabled: true,
  windowMinutes: 15,
  minRequests: 20,
  serverErrorRate: { enabled: true, threshold: 0.05 },
  authFailures: { enabled: true, threshold: 30 },
  slowP95: { enabled: true, threshold: 5000 },
  rateLimited: { enabled: true, threshold: 10 },
};

export const ALERT_SETTINGS_KEY = 'mcp.alert_rules';

const RULE_KEY = {
  server_error_rate: 'serverErrorRate',
  auth_failures: 'authFailures',
  slow_p95: 'slowP95',
  rate_limited: 'rateLimited',
} as const satisfies Record<AlertRule, keyof AlertRules>;

export const ALERT_RULE_LABELS: Record<AlertRule, string> = localized({
  server_error_rate: '서버 오류율',
  auth_failures: '인증 실패',
  slow_p95: '응답 지연 (p95)',
  rate_limited: '요청 한도 초과',
});

/** A rule's value for display: a share, a count or milliseconds. */
export function formatAlertValue(rule: AlertRule, value: number | null): string {
  if (value === null) return '–';
  if (rule === 'server_error_rate') return `${(value * 100).toFixed(1)}%`;
  if (rule === 'slow_p95') return `${Math.round(value).toLocaleString('en-US')}ms`;
  return t`${Math.round(value).toLocaleString('en-US')}건`;
}

export interface RuleMeasure {
  rule: AlertRule;
  label: string;
  enabled: boolean;
  threshold: number;
  /** null when the window has too few requests to judge a rate or a percentile. */
  value: number | null;
  breached: boolean;
}

export interface AlertView {
  id: number;
  rule: AlertRule;
  label: string;
  openedAt: string;
  resolvedAt: string | null;
  threshold: number;
  openValue: number;
  peakValue: number;
  lastValue: number;
}

function alertView(a: typeof mcpAlerts.$inferSelect): AlertView {
  return {
    id: a.id,
    rule: a.rule as AlertRule,
    label: ALERT_RULE_LABELS[a.rule as AlertRule] ?? a.rule,
    openedAt: a.openedAt.toISOString(),
    resolvedAt: a.resolvedAt?.toISOString() ?? null,
    threshold: a.threshold,
    openValue: a.openValue,
    peakValue: a.peakValue,
    lastValue: a.lastValue,
  };
}

export class McpAlerts {
  constructor(
    private readonly db: Db,
    private readonly opts: { consoleUrl?: string } = {},
  ) {}

  async rules(): Promise<AlertRules> {
    const [row] = await this.db
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, ALERT_SETTINGS_KEY))
      .limit(1);
    const parsed = alertRulesSchema.safeParse({
      ...DEFAULT_ALERT_RULES,
      ...(row?.value as object | undefined),
    });
    return parsed.success ? parsed.data : DEFAULT_ALERT_RULES;
  }

  async setRules(input: AlertRules, actor: { userId: string | null; ip?: string | null }) {
    const value = alertRulesSchema.parse(input);
    await this.db.transaction(async (tx) => {
      await tx
        .insert(systemSettings)
        .values({ key: ALERT_SETTINGS_KEY, value, updatedBy: actor.userId })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { value, updatedBy: actor.userId, updatedAt: new Date() },
        });
      await appendAudit(tx, {
        channel: 'console',
        actorType: 'user',
        actorUserId: actor.userId,
        action: 'admin.mcp.alert_rules',
        entityType: 'system_setting',
        entityId: ALERT_SETTINGS_KEY,
        summary: value.enabled ? t`MCP 알림 규칙 변경` : t`MCP 알림 끔`,
        data: value,
        ip: actor.ip ?? null,
      });
    });
    return value;
  }

  /** Each rule's current value over the window ending at `now`. */
  async measure(rules: AlertRules, now = new Date()): Promise<RuleMeasure[]> {
    const from = new Date(now.getTime() - rules.windowMinutes * 60_000).toISOString();
    const [r] = await this.db.execute<Record<string, unknown>>(sql`
      select count(*) filter (where status <> 'unauthorized')::int as requests,
             count(*) filter (where ${sql.raw(trafficSql.serverFailed())})::int as server_errors,
             count(*) filter (where ${sql.raw(trafficSql.authFailed())})::int as auth_failures,
             count(*) filter (where error_code = 'rate_limited')::int as rate_limited,
             count(*) filter (where status <> 'unauthorized' and ${sql.raw(trafficSql.business())})::int as business,
             percentile_cont(0.95) within group (order by duration_ms)
               filter (where status <> 'unauthorized' and ${sql.raw(trafficSql.business())}) as p95
        from mcp_requests
       where occurred_at >= ${from}::timestamptz and occurred_at < ${now.toISOString()}::timestamptz`);
    const n = (k: string) => Number(r?.[k] ?? 0);
    const enough = (count: number) => count >= rules.minRequests;
    const values: Record<AlertRule, number | null> = {
      server_error_rate: enough(n('requests')) ? n('server_errors') / n('requests') : null,
      auth_failures: n('auth_failures'),
      slow_p95: enough(n('business')) && r?.p95 !== null ? Math.round(Number(r?.p95)) : null,
      rate_limited: n('rate_limited'),
    };
    return ALERT_RULES.map((rule) => {
      const config = rules[RULE_KEY[rule]];
      const value = values[rule];
      const enabled = rules.enabled && config.enabled;
      return {
        rule,
        label: ALERT_RULE_LABELS[rule],
        enabled,
        threshold: config.threshold,
        value,
        breached: enabled && value !== null && value >= config.threshold,
      };
    });
  }

  /** Opens, updates and resolves alerts; returns what changed. Safe to run concurrently. */
  async evaluate(now = new Date()) {
    const rules = await this.rules();
    const measures = await this.measure(rules, now);
    const open = await this.db.select().from(mcpAlerts).where(isNull(mcpAlerts.resolvedAt));
    const opened: AlertView[] = [];
    const resolved: AlertView[] = [];
    for (const m of measures) {
      const current = open.find((a) => a.rule === m.rule);
      if (m.breached && !current) {
        const value = m.value as number;
        await this.db.transaction(async (tx) => {
          const [row] = await tx
            .insert(mcpAlerts)
            .values({
              rule: m.rule,
              openedAt: now,
              threshold: m.threshold,
              openValue: value,
              peakValue: value,
              lastValue: value,
              lastEvaluatedAt: now,
            })
            // Another evaluation opened it first: nothing to notify.
            .onConflictDoNothing()
            .returning();
          if (!row) return;
          await this.notify(tx, row, 'opened', rules);
          opened.push(alertView(row));
        });
      } else if (m.breached && current) {
        const value = m.value as number;
        await this.db
          .update(mcpAlerts)
          .set({ lastValue: value, peakValue: Math.max(current.peakValue, value), lastEvaluatedAt: now })
          .where(eq(mcpAlerts.id, current.id));
      } else if (current) {
        await this.db.transaction(async (tx) => {
          const [row] = await tx
            .update(mcpAlerts)
            .set({ resolvedAt: now, lastValue: m.value ?? current.lastValue, lastEvaluatedAt: now })
            .where(and(eq(mcpAlerts.id, current.id), isNull(mcpAlerts.resolvedAt)))
            .returning();
          if (!row) return;
          await this.notify(tx, row, 'resolved', rules);
          resolved.push(alertView(row));
        });
      }
    }
    return { opened, resolved };
  }

  /** Rules, their current values, open alerts and recent history, for the console. */
  async state(now = new Date()) {
    const rules = await this.rules();
    const [measures, open, history] = await Promise.all([
      this.measure(rules, now),
      this.db.select().from(mcpAlerts).where(isNull(mcpAlerts.resolvedAt)).orderBy(desc(mcpAlerts.openedAt)),
      this.db.select().from(mcpAlerts).orderBy(desc(mcpAlerts.openedAt)).limit(30),
    ]);
    return {
      rules,
      defaults: DEFAULT_ALERT_RULES,
      measures,
      open: open.map(alertView),
      history: history.map(alertView),
    };
  }

  /** Active internal users who may see MCP traffic. */
  private async recipients(tx: DbOrTx) {
    return tx
      .selectDistinct({ email: users.email })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(
        and(
          eq(users.status, 'active'),
          eq(users.userType, 'internal'),
          sql`'admin:mcp' = any(${roles.permissions})`,
        ),
      );
  }

  private async notify(
    tx: Tx,
    alert: typeof mcpAlerts.$inferSelect,
    change: 'opened' | 'resolved',
    rules: AlertRules,
  ) {
    const rule = alert.rule as AlertRule;
    const link = this.opts.consoleUrl
      ? `${this.opts.consoleUrl.replace(/\/$/, '')}/console/mcp/traffic`
      : null;
    const label = () => tr(ALERT_RULE_LABELS[rule]);
    const subject = () =>
      change === 'opened'
        ? t`[MCP 알림] ${label()} ${formatAlertValue(rule, alert.openValue)} (기준 ${formatAlertValue(rule, alert.threshold)})`
        : t`[MCP 알림 해소] ${label()} ${formatAlertValue(rule, alert.lastValue)}`;
    const body = () =>
      [
        change === 'opened'
          ? t`최근 ${rules.windowMinutes}분 동안 ${label()}이(가) ${formatAlertValue(rule, alert.openValue)}로 기준 ${formatAlertValue(rule, alert.threshold)}을(를) 넘었습니다.`
          : t`${label()}이(가) 기준 ${formatAlertValue(rule, alert.threshold)} 아래로 돌아왔습니다. 최고 ${formatAlertValue(rule, alert.peakValue)}.`,
        t`발생: ${alert.openedAt.toISOString()}`,
        ...(alert.resolvedAt ? [t`해소: ${alert.resolvedAt.toISOString()}`] : []),
        ...(link ? ['', t`트래픽 관측: ${link}`] : []),
      ].join('\n');
    for (const r of await this.recipients(tx)) {
      await queueMail(tx, {
        to: r.email,
        subject,
        body,
        relatedType: 'mcp_alert',
      });
    }
  }
}

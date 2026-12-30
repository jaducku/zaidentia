import { t } from '@zaidentia/shared/i18n';
import type { ToolDefinition } from './types.js';
import { VIEW_NAMES } from './views.js';

/**
 * Connection profile (ADR-0032): what one MCP connection lists and returns. A host picks it
 * in the endpoint URL (`/mcp?profile=compact&toolsets=orders,quality`), because that is the
 * one thing every host lets a person configure. Permissions are unaffected: a profile only
 * narrows what the account could already use.
 */
export interface McpProfile {
  /** Trim the listing and the result text for a small context window. */
  compact: boolean;
  /** Toolsets offered to the model; `null` offers every one. */
  toolsets: ReadonlySet<Toolset> | null;
  /** Offer no tool that changes data, to the model or to a view. */
  readOnly: boolean;
  /** Serve MCP App views, their app-only tools and structured results. */
  ui: boolean;
}

export const STANDARD_PROFILE: McpProfile = { compact: false, toolsets: null, readOnly: false, ui: true };

/** Tools that open no view (who am I, language, reference codes). Offered with every toolset. */
export const CORE_TOOLSET = 'core';
/** A toolset is the tools of one MCP App view, so a person picks work areas they already know. */
export const TOOLSET_NAMES = [CORE_TOOLSET, ...VIEW_NAMES] as const;
export type Toolset = (typeof TOOLSET_NAMES)[number];

/** The view that only opens input forms for other tools. */
const FORMS_VIEW = 'forms';

export function toolsetOf(def: Pick<ToolDefinition, 'ui'>): Toolset {
  return (def.ui?.view ?? CORE_TOOLSET) as Toolset;
}

export class ProfileError extends Error {}

const ON = new Set(['', '1', 'true', 'on', 'yes']);
const OFF = new Set(['0', 'false', 'off', 'no']);

/**
 * The options of the address, by the name people may type them with. A Map, because a plain
 * object also answers to `constructor`.
 */
const OPTIONS = new Map<string, 'profile' | 'toolsets' | 'readonly' | 'ui'>([
  ['profile', 'profile'],
  ['toolsets', 'toolsets'],
  ['toolset', 'toolsets'],
  ['readonly', 'readonly'],
  ['ui', 'ui'],
]);

/** A value from the address as it is repeated in a message: short and without control characters. */
function shown(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, '');
  return clean.length > 40 ? `${clean.slice(0, 40)}…` : clean;
}

function flag(name: string, values: string[], fallback: boolean): boolean {
  let result: boolean | undefined;
  for (const raw of values) {
    const value = raw.trim().toLowerCase();
    const on = ON.has(value);
    if (!on && !OFF.has(value)) {
      throw new ProfileError(
        t`MCP 주소의 ${name} 값 '${shown(raw)}'을(를) 알 수 없습니다. on 또는 off를 쓰세요.`,
      );
    }
    if (result !== undefined && result !== on) {
      throw new ProfileError(t`MCP 주소에 ${name}이(가) 서로 다른 값으로 두 번 있습니다.`);
    }
    result = on;
  }
  return result ?? fallback;
}

/**
 * Reads the profile from the endpoint's query string. Whatever the server does not understand
 * is an error rather than a silent fallback, names included: `?readOnly=1` is read as meant,
 * and `?readonyl=1` is refused instead of answered with a connection that can write.
 * Names are compared without regard to case, `-` and `_`.
 */
export function parseProfile(params: URLSearchParams): McpProfile {
  const given: Record<'profile' | 'toolsets' | 'readonly' | 'ui', string[]> = {
    profile: [],
    toolsets: [],
    readonly: [],
    ui: [],
  };
  for (const [name, value] of params) {
    const option = OPTIONS.get(name.toLowerCase().replace(/[-_]/g, ''));
    if (!option) {
      throw new ProfileError(
        t`MCP 주소의 '${shown(name)}'은(는) 모르는 옵션입니다. 쓸 수 있는 옵션: profile, toolsets, readonly, ui`,
      );
    }
    given[option].push(value);
  }

  const names = new Set(given.profile.map((value) => value.trim().toLowerCase()));
  const unknownProfile = [...names].find((name) => name !== 'standard' && name !== 'compact');
  if (unknownProfile !== undefined) {
    throw new ProfileError(
      t`MCP 주소의 profile 값 '${shown(unknownProfile)}'을(를) 알 수 없습니다. standard 또는 compact를 쓰세요.`,
    );
  }
  if (names.size > 1)
    throw new ProfileError(t`MCP 주소에 ${'profile'}이(가) 서로 다른 값으로 두 번 있습니다.`);

  // Given more than once, the lists are added up: `toolsets=orders&toolsets=quality`.
  const requested: string[] = [];
  for (const value of given.toolsets) {
    const named = value
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean);
    // `toolsets=` names nothing. Read as every toolset it would be the widest list, without a word.
    if (!named.length) {
      throw new ProfileError(
        t`MCP 주소의 toolsets에 값이 없습니다. 쓸 수 있는 값: ${TOOLSET_NAMES.join(', ')}`,
      );
    }
    requested.push(...named);
  }
  const unknown = requested.filter(
    (value) => value !== 'all' && !(TOOLSET_NAMES as readonly string[]).includes(value),
  );
  if (unknown.length) {
    throw new ProfileError(
      t`MCP 주소의 toolsets 값 '${shown(unknown.join(', '))}'을(를) 알 수 없습니다. 쓸 수 있는 값: ${TOOLSET_NAMES.join(', ')}`,
    );
  }
  const toolsets =
    requested.length && !requested.includes('all')
      ? new Set<Toolset>([CORE_TOOLSET, ...(requested as Toolset[])])
      : null;

  return {
    compact: names.has('compact'),
    toolsets,
    readOnly: flag('readonly', given.readonly, false),
    ui: flag('ui', given.ui, true),
  };
}

export function isStandard(profile: McpProfile): boolean {
  return !profile.compact && !profile.toolsets && !profile.readOnly && profile.ui;
}

/**
 * Who a tool is listed for under a profile.
 * - `model`: the assistant may call it.
 * - `app`: only views may call it. A tool outside the chosen toolsets is kept this way,
 *   because views call tools of other work areas (pickers, links to a related record).
 * - `none`: not listed at all.
 */
export type Exposure = 'model' | 'app' | 'none';

export function exposureOf(def: Pick<ToolDefinition, 'ui' | 'annotations'>, profile: McpProfile): Exposure {
  if (profile.readOnly && def.annotations?.readOnlyHint !== true) return 'none';
  // A form only exists to submit a write tool from a view.
  if (def.ui?.view === FORMS_VIEW && (profile.readOnly || !profile.ui)) return 'none';
  const appOnly = !!def.ui?.visibility && !def.ui.visibility.includes('model');
  const chosen = !profile.toolsets || profile.toolsets.has(toolsetOf(def));
  if (!profile.ui) return appOnly || !chosen ? 'none' : 'model';
  if (appOnly) return 'app';
  if (chosen) return 'model';
  return def.ui ? 'app' : 'none';
}

/** Flags that say what the account may see, not what it may do. */
const SEEING = new Set(['canSeeSuppliers', 'spend']);

function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * A result as a read-only connection gets it: every "may do this" flag off (`canEdit`,
 * `can.submit`, ...), wherever it is in the data. Results say what the account may do so that a
 * view shows the buttons for it; here the tools behind those buttons are not there. A flag is
 * taken for one of doing unless it is listed as one of seeing, so a new one is off by default.
 */
export function withoutActions<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withoutActions(item)) as T;
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(value)) {
    if (typeof member === 'boolean' && /^can[A-Z]/.test(key) && !SEEING.has(key)) out[key] = false;
    else if (key === 'can' && isPlain(member)) {
      out[key] = Object.fromEntries(
        Object.entries(member).map(([name, allowed]) => [
          name,
          typeof allowed === 'boolean' && !SEEING.has(name) ? false : withoutActions(allowed),
        ]),
      );
    } else out[key] = withoutActions(member);
  }
  return out as T;
}

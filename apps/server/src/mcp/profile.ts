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

const ON = new Set(['1', 'true', 'on', 'yes']);
const OFF = new Set(['0', 'false', 'off', 'no']);

function flag(params: URLSearchParams, name: string, fallback: boolean): boolean {
  const raw = params.get(name);
  if (raw === null) return fallback;
  const value = raw.trim().toLowerCase();
  if (ON.has(value)) return true;
  if (OFF.has(value)) return false;
  throw new ProfileError(t`MCP 주소의 ${name} 값 '${raw}'을(를) 알 수 없습니다. on 또는 off를 쓰세요.`);
}

/**
 * Reads the profile from the endpoint's query string. A value the server does not know is an
 * error rather than a silent fallback: a mistyped toolset would otherwise list the wrong tools.
 * Parameters it does not know are ignored.
 */
export function parseProfile(params: URLSearchParams): McpProfile {
  const name = (params.get('profile') ?? 'standard').trim().toLowerCase();
  if (name !== 'standard' && name !== 'compact') {
    throw new ProfileError(
      t`MCP 주소의 profile 값 '${name}'을(를) 알 수 없습니다. standard 또는 compact를 쓰세요.`,
    );
  }
  const requested = params
    .getAll('toolsets')
    .flatMap((value) => value.split(','))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  let toolsets: Set<Toolset> | null = null;
  if (requested.length && !requested.includes('all')) {
    const unknown = requested.filter((value) => !(TOOLSET_NAMES as readonly string[]).includes(value));
    if (unknown.length) {
      throw new ProfileError(
        t`MCP 주소의 toolsets 값 '${unknown.join(', ')}'을(를) 알 수 없습니다. 쓸 수 있는 값: ${TOOLSET_NAMES.join(', ')}`,
      );
    }
    toolsets = new Set([CORE_TOOLSET, ...(requested as Toolset[])]);
  }
  return {
    compact: name === 'compact',
    toolsets,
    readOnly: flag(params, 'readonly', false),
    ui: flag(params, 'ui', true),
  };
}

/** The profile of a request URL; the route has already rejected the ones that do not parse. */
export function profileOfUrl(url: string | undefined): McpProfile {
  if (!url) return STANDARD_PROFILE;
  try {
    return parseProfile(new URL(url, 'http://localhost').searchParams);
  } catch {
    return STANDARD_PROFILE;
  }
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

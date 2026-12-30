import type { ToolAnnotations } from '@modelcontextprotocol/server';
import type { Permission } from '@zaidentia/shared';
import type { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import type { Actor } from '../modules/actor.js';
import type { Services } from '../services.js';
import type { McpProfile } from './profile.js';

export interface ToolContext {
  principal: Principal;
  actor: Actor;
  services: Services;
  /** Whether this user may call the named tool right now (permission and admin toggle). */
  isAvailable?: (tool: string) => boolean;
  /** Drops the cached principal after the user changed their own settings. */
  refreshPrincipal?: () => void;
  /** What this connection lists and returns (ADR-0032); absent means the standard profile. */
  profile?: McpProfile;
}

export interface ToolOutput {
  /**
   * Model-facing summary. Hosts differ in what else the model gets: some pass `data` along,
   * others (Goose, text-only connections) only this text. So it must carry what the next
   * call needs, above all the ids of the records it names; the rest goes in `data`.
   */
  text: string;
  /** Structured result for the MCP App view, and for the model where the host passes it on. */
  data?: Record<string, unknown>;
  /** View-only payload (MCP Apps `_meta`), not intended for the model's context. */
  viewOnly?: Record<string, unknown>;
}

export interface ToolDefinition<I extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  /** Shorter description listed on compact connections (ADR-0032), where every token counts. */
  compactDescription?: string;
  permission: Permission;
  input: I;
  annotations?: ToolAnnotations;
  /** Attach an MCP App view. `visibility: ['app']` hides the tool from the model (UI-only action). */
  ui?: { view: string; visibility?: Array<'model' | 'app'> };
  handler: (args: z.output<I>, ctx: ToolContext) => Promise<ToolOutput>;
}

export function defineTool<I extends z.ZodObject>(def: ToolDefinition<I>): ToolDefinition<I> {
  return def;
}

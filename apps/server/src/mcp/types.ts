import type { ToolAnnotations } from '@modelcontextprotocol/server';
import type { Permission } from '@zaidentia/shared';
import type { z } from 'zod';
import type { Principal } from '../auth/principal.js';
import type { Actor } from '../modules/actor.js';
import type { Services } from '../services.js';

export interface ToolContext {
  principal: Principal;
  actor: Actor;
  services: Services;
  /** Whether this user may call the named tool right now (permission and admin toggle). */
  isAvailable?: (tool: string) => boolean;
  /** Drops the cached principal after the user changed their own settings. */
  refreshPrincipal?: () => void;
}

export interface ToolOutput {
  /** Concise, model-facing summary. Keep it short; details go in `data`. */
  text: string;
  /** Structured result for the model and for the MCP App view. */
  data?: Record<string, unknown>;
  /** View-only payload (MCP Apps `_meta`), not intended for the model's context. */
  viewOnly?: Record<string, unknown>;
}

export interface ToolDefinition<I extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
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

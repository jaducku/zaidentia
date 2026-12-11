# ADR-0001: MCP Apps are the only business UI

- Status: accepted

## Context

The product is AI-first: buyers and engineers should work through Claude or ChatGPT rather than a separate web application. Some tasks still need structured visuals, such as tables, detail panels and confirmations.

## Decision

All internal business screens ship as MCP Apps: `ui://` HTML resources rendered by the MCP host and bound to tools through `_meta.ui.resourceUri`. There is no internal business web app. Two web UIs exist for audiences an MCP host cannot serve:

- the **admin console**, for operators;
- the **supplier portal**, because suppliers are external companies without access to the customer's AI workspace.

## Consequences

- Views must work in both hosts. They use host CSS variables, have no external network access, and are bundled as single files.
- State-changing actions that need human confirmation are app-only tools, invoked from a view.
- Hosts that do not support MCP Apps still get the text and `structuredContent` results.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function logEvent(cwd: string, record: Record<string, unknown>) {
  const dir = join(cwd, "traces");
  mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({ ts: new Date().toISOString(), ...record });
  appendFileSync(join(dir, "probe-switch.jsonl"), line + "\n", "utf8");
  console.error("[PROBE]", line);
}

export default function (pi: ExtensionAPI) {
  let switched = false;

  pi.on("turn_start", async (event, ctx) => {
    logEvent(ctx.cwd, {
      hook: "turn_start",
      turnIndex: event.turnIndex,
      model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null,
      thinkingLevel: pi.getThinkingLevel(),
    });
  });

  pi.on("before_provider_request", (event, ctx) => {
    const payload = event.payload as Record<string, unknown> | undefined;
    const keys = payload && typeof payload === "object" ? Object.keys(payload) : [];
    const serialized = JSON.stringify(payload ?? {});
    const thinkingMarkers =
      (serialized.match(/"thinking"|thoughtSignature|"thought"/g) || []).length;
    logEvent(ctx.cwd, {
      hook: "before_provider_request",
      ctxModel: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null,
      payloadModel: payload?.model ?? null,
      payloadKeys: keys,
      payloadChars: serialized.length,
      thinkingMarkers,
    });
  });

  pi.on("model_select", async (event, ctx) => {
    logEvent(ctx.cwd, {
      hook: "model_select",
      source: event.source,
      prev: event.previousModel
        ? `${event.previousModel.provider}/${event.previousModel.id}`
        : null,
      next: `${event.model.provider}/${event.model.id}`,
    });
  });

  pi.on("turn_end", async (event, ctx) => {
    const msg = event.message as Record<string, unknown>;
    logEvent(ctx.cwd, {
      hook: "turn_end",
      turnIndex: event.turnIndex,
      msgProvider: msg?.provider ?? null,
      msgModel: msg?.model ?? null,
      usage: msg?.usage ?? null,
      toolResultsCount: Array.isArray(event.toolResults) ? event.toolResults.length : 0,
    });

    if (!switched && event.turnIndex === 0) {
      switched = true;
      const target = ctx.modelRegistry.find("groq", "openai/gpt-oss-20b");
      if (!target) {
        logEvent(ctx.cwd, { hook: "switch_attempt", found: false });
        return;
      }
      const ok = await pi.setModel(target);
      logEvent(ctx.cwd, {
        hook: "switch_attempt",
        found: true,
        target: `${target.provider}/${target.id}`,
        setModelReturned: ok,
        ctxModelAfter: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null,
      });
    }
  });
}

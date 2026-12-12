declare module "@earendil-works/pi-ai" {
  export interface Api {
    id?: string;
  }

  export interface Model<TApi = Api> {
    provider: string;
    id: string;
    api?: TApi;
    reasoning?: boolean;
    contextWindow?: number;
  }
}

declare module "@earendil-works/pi-coding-agent" {
  import type { Api, Model } from "@earendil-works/pi-ai";

  export interface ExtensionContext {
    cwd: string;
    model?: Model<Api>;
    modelRegistry: {
      find(provider: string, modelId: string): Model<Api> | undefined;
      complete(
        model: Model<Api>,
        request: {
          messages: Array<{
            role: "user" | "assistant" | "system";
            content: Array<{ type: string; text?: string }>;
            timestamp?: number;
          }>;
        },
        options?: {
          maxTokens?: number;
          signal?: AbortSignal;
          cacheRetention?: "none" | "short" | "long";
          sessionId?: string;
          thinkingLevel?: string;
        },
      ): Promise<{
        content: Array<{ type: string; text?: string }>;
        usage?: Record<string, unknown>;
      }>;
    };
    ui: {
      notify(message: string, level?: "info" | "warning" | "error"): void;
    };
    sessionManager?: {
      getSessionId?(): string;
    };
  }

  export interface ExtensionAPI {
    registerFlag(name: string, opts: { description: string; type: string; default?: unknown }): void;
    getFlag(name: string): unknown;
    registerCommand(
      name: string,
      def: {
        description: string;
        handler: (args: string, ctx: ExtensionContext) => Promise<void> | void;
      },
    ): void;
    registerTool?(def: {
      name: string;
      label?: string;
      description: string;
      parameters?: Record<string, unknown>;
      execute: (
        toolCallId: string,
        params: Record<string, unknown>,
        signal?: AbortSignal,
        onUpdate?: unknown,
        ctx?: ExtensionContext,
      ) => Promise<unknown> | unknown;
    }): void;
    on(
      event: string,
      handler: (event: Record<string, any>, ctx: ExtensionContext) => Promise<unknown> | unknown,
    ): void;
    setModel(model: Model<Api>): Promise<boolean>;
    getThinkingLevel(): string;
    setThinkingLevel(level: string): void;
  }

  export function convertToLlm(messages: unknown[]): unknown[];
  export function serializeConversation(messages: unknown[]): string;
}

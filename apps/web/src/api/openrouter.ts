import type { GameState } from "@santorini/core";
import type { OpenRouterModel } from "../types";

export type LlmCredentials = {
  apiKey?: string;
  serverPassword?: string;
};

export async function fetchModels(apiKey: string): Promise<OpenRouterModel[]> {
  const response = await fetch("/api/openrouter/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey }),
  });
  const body = (await response.json()) as { ok: boolean; models?: OpenRouterModel[]; error?: string };
  if (!body.ok) throw new Error(body.error ?? "Could not fetch models.");
  return body.models ?? [];
}

export async function requestLocalLlmMove(input: {
  game: GameState;
  model: string;
  prompt?: string;
  credentials: LlmCredentials;
}): Promise<{ game: GameState; reason: string }> {
  const response = await fetch("/api/llm/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      game: input.game,
      model: input.model,
      prompt: input.prompt,
      ...input.credentials,
    }),
  });
  const body = (await response.json()) as { ok: boolean; game?: GameState; reason?: string; error?: string };
  if (!body.ok || !body.game) throw new Error(body.error ?? "The CPU could not move.");
  return { game: body.game, reason: body.reason ?? "CPU moved." };
}

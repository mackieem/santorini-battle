import type { GameState, PlayerId } from "@santorini/core";

export type PlayerKind = "human" | "cpu";

export type LocalPlayerConfig = Record<
  PlayerId,
  {
    kind: PlayerKind;
    model?: string;
  }
>;

export type OpenRouterModel = {
  id: string;
  name: string;
  contextLength?: number;
  pricing?: unknown;
};

export type RoomState = {
  code: string;
  game: GameState;
  players: Partial<Record<PlayerId, string>>;
  clients: Array<{ id: string; name: string; seat: PlayerId | "spectator" }>;
  chat: Array<{ id: string; at: number; sender: string; message: string }>;
};

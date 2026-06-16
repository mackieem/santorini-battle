import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { nanoid } from "nanoid";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import {
  applyCompleteMove,
  createGame,
  legalCompleteMoves,
  placeWorker,
  serializeForPrompt,
  type CompleteMove,
  type GameState,
  type PlayerId,
  type WorkerId,
} from "@santorini/core";

type Seat = PlayerId | "spectator";

type Client = {
  id: string;
  name: string;
  roomCode?: string;
  seat: Seat;
  socket: WebSocket;
};

type Room = {
  code: string;
  createdAt: number;
  game: GameState;
  clients: Map<string, Client>;
  players: Partial<Record<PlayerId, string>>;
  chat: ChatMessage[];
};

type ChatMessage = {
  id: string;
  at: number;
  sender: string;
  message: string;
};

const port = Number(process.env.PORT ?? 4173);
const publicOrigin = process.env.PUBLIC_ORIGIN ?? "http://localhost:4173";
const rooms = new Map<string, Room>();
const clients = new Map<string, Client>();

const app = express();
app.use(express.json({ limit: "128kb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/openrouter/verify", async (req, res) => {
  const parsed = openRouterKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: "Invalid request." });
    return;
  }

  const result = await listOpenRouterModels(parsed.data.apiKey);
  if (!result.ok) {
    res.status(401).json(result);
    return;
  }

  res.json({ ok: true, modelCount: result.models.length });
});

app.post("/api/openrouter/models", async (req, res) => {
  const parsed = openRouterKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: "Invalid request." });
    return;
  }

  const result = await listOpenRouterModels(parsed.data.apiKey);
  res.status(result.ok ? 200 : 401).json(result);
});

app.post("/api/openrouter/server-key/unlock", (req, res) => {
  const parsed = z.object({ password: z.string().min(1) }).safeParse(req.body);
  const configuredKey = process.env.OPENROUTER_API_KEY;
  const configuredPassword = process.env.SERVER_LLM_PASSWORD;

  if (!configuredKey || !configuredPassword) {
    res.status(404).json({ ok: false, error: "Server LLM key is not configured." });
    return;
  }
  if (!parsed.success || parsed.data.password !== configuredPassword) {
    res.status(403).json({ ok: false, error: "Invalid password." });
    return;
  }

  res.json({ ok: true });
});

app.post("/api/llm/move", async (req, res) => {
  const parsed = z
    .object({
      apiKey: z.string().optional(),
      serverPassword: z.string().optional(),
      model: z.string().min(1),
      prompt: z.string().max(2000).optional(),
      game: z.custom<GameState>(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ ok: false, error: "Invalid LLM move request." });
    return;
  }

  const key = resolveLlmKey(parsed.data.apiKey, parsed.data.serverPassword);
  if (!key) {
    res.status(403).json({ ok: false, error: "No valid OpenRouter key was provided." });
    return;
  }

  const legalMoves = legalCompleteMoves(parsed.data.game);
  if (legalMoves.length === 0) {
    res.status(400).json({ ok: false, error: "There are no legal moves." });
    return;
  }

  const first = await requestLlmMove(key, parsed.data.model, parsed.data.game, legalMoves, parsed.data.prompt);
  const firstValidation = validateLlmMove(parsed.data.game, first.move);
  const chosen = firstValidation.ok
    ? first
    : await requestLlmMove(
        key,
        parsed.data.model,
        parsed.data.game,
        legalMoves,
        parsed.data.prompt,
        firstValidation.error,
      );
  const finalValidation = validateLlmMove(parsed.data.game, chosen.move);
  if (!finalValidation.ok) {
    res.status(422).json({ ok: false, error: `LLM returned an illegal move: ${finalValidation.error}` });
    return;
  }

  res.json({ ok: true, game: finalValidation.state, reason: chosen.reason, move: chosen.move });
});

const staticDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");
app.use(express.static(staticDir));
app.get("*", (_req, res) => {
  res.sendFile(path.join(staticDir, "index.html"));
});

const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (socket) => {
  const client: Client = {
    id: nanoid(10),
    name: "Guest",
    seat: "spectator",
    socket,
  };
  clients.set(client.id, client);
  send(client, { type: "connected", clientId: client.id });

  socket.on("message", (raw) => {
    try {
      handleMessage(client, JSON.parse(raw.toString()));
    } catch {
      send(client, { type: "error", error: "Malformed websocket message." });
    }
  });

  socket.on("close", () => {
    leaveRoom(client);
    clients.delete(client.id);
  });
});

server.listen(port, () => {
  console.log(`Santorini Battle listening on ${publicOrigin} (port ${port})`);
});

function handleMessage(client: Client, message: unknown): void {
  const base = z.object({ type: z.string() }).safeParse(message);
  if (!base.success) {
    send(client, { type: "error", error: "Missing message type." });
    return;
  }

  switch (base.data.type) {
    case "room:create":
      createRoom(client, message);
      break;
    case "room:join":
      joinRoom(client, message);
      break;
    case "room:leave":
      leaveRoom(client);
      break;
    case "game:placeWorker":
      placeWorkerInRoom(client, message);
      break;
    case "game:completeMove":
      completeMoveInRoom(client, message);
      break;
    case "chat:send":
      sendChat(client, message);
      break;
    case "llm:move":
      void makeLlmMove(client, message);
      break;
    default:
      send(client, { type: "error", error: "Unknown message type." });
  }
}

function createRoom(client: Client, message: unknown): void {
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(32),
      seat: z.enum(["blue", "white", "spectator"]).default("blue"),
    })
    .safeParse(message);
  if (!parsed.success) {
    send(client, { type: "error", error: "Invalid create room request." });
    return;
  }

  leaveRoom(client);
  const room: Room = {
    code: makeRoomCode(),
    createdAt: Date.now(),
    game: createGame(),
    clients: new Map(),
    players: {},
    chat: [],
  };
  rooms.set(room.code, room);
  enterRoom(client, room, parsed.data.name, parsed.data.seat);
}

function joinRoom(client: Client, message: unknown): void {
  const parsed = z
    .object({
      roomCode: z.string().trim().min(4).max(8),
      name: z.string().trim().min(1).max(32),
      seat: z.enum(["blue", "white", "spectator"]).default("spectator"),
    })
    .safeParse(message);
  if (!parsed.success) {
    send(client, { type: "error", error: "Invalid join room request." });
    return;
  }

  const room = rooms.get(parsed.data.roomCode.toUpperCase());
  if (!room) {
    send(client, { type: "error", error: "Room not found." });
    return;
  }

  leaveRoom(client);
  enterRoom(client, room, parsed.data.name, parsed.data.seat);
}

function enterRoom(client: Client, room: Room, name: string, requestedSeat: Seat): void {
  const seat = requestedSeat !== "spectator" && !room.players[requestedSeat] ? requestedSeat : "spectator";
  client.name = name;
  client.roomCode = room.code;
  client.seat = seat;
  room.clients.set(client.id, client);
  if (seat !== "spectator") {
    room.players[seat] = client.id;
  }
  broadcastRoom(room);
}

function leaveRoom(client: Client): void {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (!room) {
    client.roomCode = undefined;
    client.seat = "spectator";
    return;
  }

  room.clients.delete(client.id);
  if (client.seat !== "spectator" && room.players[client.seat] === client.id) {
    delete room.players[client.seat];
  }
  client.roomCode = undefined;
  client.seat = "spectator";

  if (room.clients.size === 0) {
    rooms.delete(room.code);
  } else {
    broadcastRoom(room);
  }
}

function placeWorkerInRoom(client: Client, message: unknown): void {
  const parsed = z
    .object({
      workerId: z.enum(["blue-1", "blue-2", "white-1", "white-2"]),
      position: positionSchema,
    })
    .safeParse(message);
  const room = getClientRoom(client);
  if (!room || !parsed.success) return;
  if (!canControlWorker(client, parsed.data.workerId)) {
    send(client, { type: "error", error: "You do not control that worker." });
    return;
  }

  const result = placeWorker(room.game, parsed.data.workerId, parsed.data.position);
  if (!result.ok) {
    send(client, { type: "error", error: result.error });
    return;
  }
  room.game = result.state;
  broadcastRoom(room);
}

function completeMoveInRoom(client: Client, message: unknown): void {
  const parsed = completeMoveSchema.safeParse(message);
  const room = getClientRoom(client);
  if (!room || !parsed.success) return;
  if (!canControlWorker(client, parsed.data.workerId)) {
    send(client, { type: "error", error: "You do not control that worker." });
    return;
  }

  const result = applyCompleteMove(room.game, parsed.data);
  if (!result.ok) {
    send(client, { type: "error", error: result.error });
    return;
  }
  room.game = result.state;
  broadcastRoom(room);
}

function sendChat(client: Client, message: unknown): void {
  const parsed = z.object({ message: z.string().trim().min(1).max(500) }).safeParse(message);
  const room = getClientRoom(client);
  if (!room || !parsed.success) return;

  room.chat.push({
    id: nanoid(10),
    at: Date.now(),
    sender: client.name,
    message: parsed.data.message,
  });
  room.chat = room.chat.slice(-80);
  broadcastRoom(room);
}

async function makeLlmMove(client: Client, message: unknown): Promise<void> {
  const parsed = z
    .object({
      apiKey: z.string().optional(),
      serverPassword: z.string().optional(),
      model: z.string().min(1),
      prompt: z.string().max(2000).optional(),
    })
    .safeParse(message);
  const room = getClientRoom(client);
  if (!room || !parsed.success) return;

  const key = resolveLlmKey(parsed.data.apiKey, parsed.data.serverPassword);
  if (!key) {
    send(client, { type: "error", error: "No valid OpenRouter key was provided." });
    return;
  }

  const legalMoves = legalCompleteMoves(room.game);
  if (legalMoves.length === 0) {
    send(client, { type: "error", error: "There are no legal LLM moves." });
    return;
  }

  const first = await requestLlmMove(key, parsed.data.model, room.game, legalMoves, parsed.data.prompt);
  const validated = validateLlmMove(room.game, first.move);
  const chosen = validated.ok
    ? first
    : await requestLlmMove(key, parsed.data.model, room.game, legalMoves, parsed.data.prompt, validated.error);
  const finalValidation = validateLlmMove(room.game, chosen.move);
  if (!finalValidation.ok) {
    send(client, { type: "error", error: `LLM returned an illegal move: ${finalValidation.error}` });
    return;
  }

  room.game = finalValidation.state;
  room.chat.push({
    id: nanoid(10),
    at: Date.now(),
    sender: `${room.game.currentPlayer === "blue" ? "White" : "Blue"} CPU`,
    message: chosen.reason,
  });
  broadcastRoom(room);
}

function validateLlmMove(state: GameState, move?: CompleteMove): ReturnType<typeof applyCompleteMove> {
  if (!move) return { ok: false, error: "The model did not return a move." };
  return applyCompleteMove(state, move);
}

async function requestLlmMove(
  apiKey: string,
  model: string,
  state: GameState,
  legalMoves: CompleteMove[],
  customPrompt?: string,
  retryError?: string,
): Promise<{ move?: CompleteMove; reason: string }> {
  const prompt = [
    "You are choosing one legal move for vanilla Santorini.",
    "Return only JSON with workerId, moveTo, buildAt, and reason.",
    "Coordinates are zero-based x/y from 0 to 4.",
    retryError ? `Your previous move was illegal: ${retryError}` : "",
    customPrompt ? `Player prompt: ${customPrompt}` : "",
    serializeForPrompt(state),
    `Legal moves: ${JSON.stringify(legalMoves.slice(0, 80))}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": publicOrigin,
      "X-Title": "Santorini Battle",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0.2,
    }),
  });

  if (!response.ok) return { reason: `OpenRouter request failed with ${response.status}.` };
  const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = body.choices?.[0]?.message?.content;
  if (!content) return { reason: "The model did not return content." };

  try {
    const parsed = llmMoveSchema.parse(JSON.parse(content));
    return { move: parsed, reason: parsed.reason };
  } catch {
    return { reason: "The model returned invalid JSON." };
  }
}

async function listOpenRouterModels(apiKey: string): Promise<
  | { ok: true; models: Array<{ id: string; name: string; contextLength?: number; pricing?: unknown }> }
  | { ok: false; error: string }
> {
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) return { ok: false, error: `OpenRouter rejected the key (${response.status}).` };
    const body = (await response.json()) as {
      data?: Array<{ id: string; name?: string; context_length?: number; pricing?: unknown }>;
    };
    return {
      ok: true,
      models: (body.data ?? []).map((model) => ({
        id: model.id,
        name: model.name ?? model.id,
        contextLength: model.context_length,
        pricing: model.pricing,
      })),
    };
  } catch {
    return { ok: false, error: "Could not reach OpenRouter." };
  }
}

function getClientRoom(client: Client): Room | undefined {
  if (!client.roomCode) {
    send(client, { type: "error", error: "You are not in a room." });
    return undefined;
  }
  const room = rooms.get(client.roomCode);
  if (!room) {
    send(client, { type: "error", error: "Room not found." });
  }
  return room;
}

function canControlWorker(client: Client, workerId: WorkerId): boolean {
  return client.seat !== "spectator" && workerId.startsWith(client.seat);
}

function resolveLlmKey(apiKey?: string, password?: string): string | undefined {
  if (apiKey?.trim()) return apiKey.trim();
  if (
    password &&
    process.env.SERVER_LLM_PASSWORD &&
    process.env.OPENROUTER_API_KEY &&
    password === process.env.SERVER_LLM_PASSWORD
  ) {
    return process.env.OPENROUTER_API_KEY;
  }
  return undefined;
}

function broadcastRoom(room: Room): void {
  const payload = {
    type: "room:state",
    room: {
      code: room.code,
      game: room.game,
      players: room.players,
      chat: room.chat,
      clients: [...room.clients.values()].map((client) => ({
        id: client.id,
        name: client.name,
        seat: client.seat,
      })),
    },
  };
  for (const client of room.clients.values()) send(client, payload);
}

function send(client: Client, payload: unknown): void {
  if (client.socket.readyState === WebSocket.OPEN) {
    client.socket.send(JSON.stringify(payload));
  }
}

function makeRoomCode(): string {
  let code = "";
  do {
    code = nanoid(5).replace(/[^a-z0-9]/gi, "").toUpperCase().padEnd(5, "X").slice(0, 5);
  } while (rooms.has(code));
  return code;
}

const positionSchema = z.object({
  x: z.number().int().min(0).max(4),
  y: z.number().int().min(0).max(4),
});

const openRouterKeySchema = z.object({
  apiKey: z.string().trim().min(8),
});

const completeMoveSchema = z.object({
  workerId: z.enum(["blue-1", "blue-2", "white-1", "white-2"]),
  moveTo: positionSchema,
  buildAt: positionSchema,
});

const llmMoveSchema = completeMoveSchema.extend({
  reason: z.string().trim().min(1).max(500),
});

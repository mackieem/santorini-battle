import type { CompleteMove, Position, WorkerId } from "@santorini/core";
import type { RoomState } from "../types";

export type ServerEvent =
  | { type: "connected"; clientId: string }
  | { type: "room:state"; room: RoomState }
  | { type: "error"; error: string };

export type ClientMessage =
  | { type: "room:create"; name: string; seat: "blue" | "white" | "spectator" }
  | { type: "room:join"; roomCode: string; name: string; seat: "blue" | "white" | "spectator" }
  | { type: "room:leave" }
  | { type: "game:placeWorker"; workerId: WorkerId; position: Position }
  | ({ type: "game:completeMove" } & CompleteMove)
  | { type: "chat:send"; message: string }
  | { type: "llm:move"; apiKey?: string; serverPassword?: string; model: string; prompt?: string };

export function connectWebSocket(onEvent: (event: ServerEvent) => void): WebSocket {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
  socket.addEventListener("message", (event) => onEvent(JSON.parse(event.data) as ServerEvent));
  return socket;
}

export function sendWs(socket: WebSocket | undefined, message: ClientMessage): void {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

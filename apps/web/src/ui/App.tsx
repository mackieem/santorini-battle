import { Eye, EyeOff, Play, Plus, RefreshCw, Send, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyCompleteMove,
  createGame,
  placeWorker,
  type CompleteMove,
  type GameState,
  type PlayerId,
  type Position,
  type WorkerId,
} from "@santorini/core";
import { BoardCanvas } from "./BoardCanvas";
import { fetchModels, requestLocalLlmMove, type LlmCredentials } from "../api/openrouter";
import { connectWebSocket, sendWs, type ServerEvent } from "../net/ws";
import type { LocalPlayerConfig, OpenRouterModel, RoomState } from "../types";

type Screen = "title" | "local-setup" | "local-game" | "online-lobby" | "online-game";
type Selection = { workerId?: WorkerId; moveTo?: Position };

const defaultPlayers: LocalPlayerConfig = {
  blue: { kind: "human" },
  white: { kind: "human" },
};

const fallbackModels: OpenRouterModel[] = [
  { id: "google/gemini-2.0-flash-exp:free", name: "Gemini Flash Free" },
  { id: "meta-llama/llama-3.2-3b-instruct:free", name: "Llama 3.2 3B Free" },
  { id: "mistralai/mistral-7b-instruct:free", name: "Mistral 7B Free" },
];

export function App() {
  const [screen, setScreen] = useState<Screen>("title");
  const [game, setGame] = useState<GameState>(() => createGame());
  const [selection, setSelection] = useState<Selection>({});
  const [players, setPlayers] = useState<LocalPlayerConfig>(defaultPlayers);
  const [name, setName] = useState("Player");
  const [roomCode, setRoomCode] = useState("");
  const [seat, setSeat] = useState<PlayerId | "spectator">("blue");
  const [room, setRoom] = useState<RoomState>();
  const [clientId, setClientId] = useState("");
  const [chatHidden, setChatHidden] = useState(false);
  const [chatDraft, setChatDraft] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [serverPassword, setServerPassword] = useState("");
  const [models, setModels] = useState<OpenRouterModel[]>(fallbackModels);
  const [selectedModel, setSelectedModel] = useState(fallbackModels[0].id);
  const [agentPrompt, setAgentPrompt] = useState("Win if possible; otherwise improve board position.");
  const [status, setStatus] = useState("");
  const socketRef = useRef<WebSocket>();

  const currentGame = room?.game ?? game;
  const credentials: LlmCredentials = useMemo(
    () => ({ apiKey: apiKey.trim() || undefined, serverPassword: serverPassword.trim() || undefined }),
    [apiKey, serverPassword],
  );

  useEffect(() => {
    if (screen !== "online-lobby" && screen !== "online-game") return;
    if (socketRef.current) return;

    socketRef.current = connectWebSocket((event: ServerEvent) => {
      if (event.type === "connected") setClientId(event.clientId);
      if (event.type === "room:state") {
        setRoom(event.room);
        setScreen("online-game");
      }
      if (event.type === "error") setStatus(event.error);
    });

    return () => {
      socketRef.current?.close();
      socketRef.current = undefined;
    };
  }, [screen]);

  useEffect(() => {
    if (screen !== "local-game") return;
    const current = players[game.currentPlayer];
    if (game.phase !== "move" || current.kind !== "cpu" || !current.model) return;
    let cancelled = false;
    setStatus("CPU is thinking...");
    requestLocalLlmMove({ game, model: current.model, prompt: agentPrompt, credentials })
      .then((result) => {
        if (!cancelled) {
          setGame(result.game);
          setStatus(result.reason);
        }
      })
      .catch((error: Error) => !cancelled && setStatus(error.message));
    return () => {
      cancelled = true;
    };
  }, [agentPrompt, credentials, game, players, screen]);

  async function loadModels() {
    if (!apiKey.trim()) {
      setModels(fallbackModels);
      setStatus("Enter an OpenRouter key to fetch your available models.");
      return;
    }
    try {
      const nextModels = await fetchModels(apiKey.trim());
      const visible = nextModels.length > 0 ? nextModels : fallbackModels;
      setModels(visible);
      setSelectedModel(visible[0].id);
      setStatus(`Loaded ${visible.length} models.`);
    } catch (error) {
      setModels(fallbackModels);
      setStatus(error instanceof Error ? error.message : "Could not load models.");
    }
  }

  function startLocal() {
    setGame(createGame());
    setSelection({});
    setScreen("local-game");
  }

  function handleBoardClick(position: Position) {
    if (screen === "online-game") {
      handleOnlineBoardClick(position);
      return;
    }
    if (screen !== "local-game") return;

    const next = applyBoardClick(game, selection, position);
    setSelection(next.selection);
    if (next.game) setGame(next.game);
    if (next.error) setStatus(next.error);
  }

  function handleOnlineBoardClick(position: Position) {
    if (!room) return;
    const mySeat = room.clients.find((client) => client.id === clientId)?.seat;
    if (mySeat === "spectator") return;
    const next = applyBoardClick(room.game, selection, position, (message) => sendWs(socketRef.current, message));
    setSelection(next.selection);
    if (next.error) setStatus(next.error);
  }

  function requestOnlineLlmMove() {
    sendWs(socketRef.current, {
      type: "llm:move",
      model: selectedModel,
      prompt: agentPrompt,
      ...credentials,
    });
  }

  return (
    <main className="app-shell">
      {screen === "title" && (
        <section className="title-screen">
          <div>
            <p className="eyebrow">Vanilla rules · Online rooms · Optional CPU agents</p>
            <h1>Santorini Battle</h1>
            <div className="title-actions">
              <button className="primary" onClick={() => setScreen("local-setup")}>
                <Play size={18} /> Play Santorini
              </button>
              <button onClick={() => setScreen("online-lobby")}>
                <Users size={18} /> Online Rooms
              </button>
            </div>
          </div>
        </section>
      )}

      {screen === "local-setup" && (
        <section className="setup-screen">
          <Panel title="Local Players">
            <PlayerSelect player="blue" players={players} setPlayers={setPlayers} model={selectedModel} />
            <PlayerSelect player="white" players={players} setPlayers={setPlayers} model={selectedModel} />
            {(players.blue.kind === "cpu" || players.white.kind === "cpu") && (
              <AgentSettings
                apiKey={apiKey}
                setApiKey={setApiKey}
                serverPassword={serverPassword}
                setServerPassword={setServerPassword}
                models={models}
                selectedModel={selectedModel}
                setSelectedModel={setSelectedModel}
                agentPrompt={agentPrompt}
                setAgentPrompt={setAgentPrompt}
                loadModels={loadModels}
              />
            )}
            <button className="primary" onClick={startLocal}>
              <Play size={18} /> Start Local Game
            </button>
          </Panel>
        </section>
      )}

      {screen === "online-lobby" && (
        <section className="setup-screen">
          <Panel title="Online Room">
            <label>
              Display name
              <input value={name} onChange={(event) => setName(event.target.value)} maxLength={32} />
            </label>
            <label>
              Seat
              <select value={seat} onChange={(event) => setSeat(event.target.value as PlayerId | "spectator")}>
                <option value="blue">Blue</option>
                <option value="white">White</option>
                <option value="spectator">Spectator</option>
              </select>
            </label>
            <div className="button-row">
              <button
                className="primary"
                onClick={() => sendWs(socketRef.current, { type: "room:create", name, seat })}
              >
                <Plus size={18} /> Host Room
              </button>
              <input
                value={roomCode}
                onChange={(event) => setRoomCode(event.target.value.toUpperCase())}
                placeholder="ROOM"
                maxLength={5}
              />
              <button onClick={() => sendWs(socketRef.current, { type: "room:join", roomCode, name, seat })}>
                Join
              </button>
            </div>
          </Panel>
        </section>
      )}

      {(screen === "local-game" || screen === "online-game") && (
        <section className="game-layout">
          <div className="board-zone">
            <BoardCanvas game={currentGame} selection={selection} onCellClick={handleBoardClick} />
          </div>
          <aside className="side-panel">
            <div className="panel-header">
              <div>
                <h2>{screen === "online-game" ? `Room ${room?.code}` : "Local Game"}</h2>
                <p>{currentGame.phase === "game-over" ? `${currentGame.winner} wins` : `${currentGame.currentPlayer} to move`}</p>
              </div>
              <button className="icon-button" onClick={() => setChatHidden((value) => !value)}>
                {chatHidden ? <Eye size={18} /> : <EyeOff size={18} />}
              </button>
            </div>

            {status && <p className="status">{status}</p>}

            {screen === "online-game" && (
              <div className="compact-controls">
                <AgentSettings
                  apiKey={apiKey}
                  setApiKey={setApiKey}
                  serverPassword={serverPassword}
                  setServerPassword={setServerPassword}
                  models={models}
                  selectedModel={selectedModel}
                  setSelectedModel={setSelectedModel}
                  agentPrompt={agentPrompt}
                  setAgentPrompt={setAgentPrompt}
                  loadModels={loadModels}
                  compact
                />
                <button onClick={requestOnlineLlmMove}>
                  <RefreshCw size={16} /> CPU Move
                </button>
              </div>
            )}

            {!chatHidden && (
              <Chat
                room={room}
                localLog={game.log}
                draft={chatDraft}
                setDraft={setChatDraft}
                sendMessage={() => {
                  sendWs(socketRef.current, { type: "chat:send", message: chatDraft });
                  setChatDraft("");
                }}
                online={screen === "online-game"}
              />
            )}
          </aside>
        </section>
      )}
    </main>
  );
}

function applyBoardClick(
  game: GameState,
  selection: Selection,
  position: Position,
  sendOnline?: (message: Parameters<typeof sendWs>[1]) => void,
): { game?: GameState; selection: Selection; error?: string } {
  if (game.phase === "setup") {
    const workerId = game.setupRemaining[0];
    if (sendOnline) {
      sendOnline({ type: "game:placeWorker", workerId, position });
      return { selection: {} };
    }
    const result = placeWorker(game, workerId, position);
    return result.ok ? { game: result.state, selection: {} } : { selection, error: result.error };
  }

  if (game.phase !== "move") return { selection };

  const clickedWorker = game.board[position.y][position.x].workerId;
  if (clickedWorker?.startsWith(game.currentPlayer)) return { selection: { workerId: clickedWorker } };
  if (!selection.workerId) return { selection, error: "Select one of your workers first." };
  if (!selection.moveTo) return { selection: { ...selection, moveTo: position } };

  const move: CompleteMove = { workerId: selection.workerId, moveTo: selection.moveTo, buildAt: position };
  if (sendOnline) {
    sendOnline({ type: "game:completeMove", ...move });
    return { selection: {} };
  }
  const result = applyCompleteMove(game, move);
  return result.ok ? { game: result.state, selection: {} } : { selection: {}, error: result.error };
}

function PlayerSelect(props: {
  player: PlayerId;
  players: LocalPlayerConfig;
  setPlayers: (players: LocalPlayerConfig) => void;
  model: string;
}) {
  const config = props.players[props.player];
  return (
    <label>
      {props.player === "blue" ? "Blue" : "White"} player
      <select
        value={config.kind}
        onChange={(event) =>
          props.setPlayers({
            ...props.players,
            [props.player]: { kind: event.target.value as "human" | "cpu", model: props.model },
          })
        }
      >
        <option value="human">Human</option>
        <option value="cpu">CPU / LLM</option>
      </select>
    </label>
  );
}

function AgentSettings(props: {
  apiKey: string;
  setApiKey: (value: string) => void;
  serverPassword: string;
  setServerPassword: (value: string) => void;
  models: OpenRouterModel[];
  selectedModel: string;
  setSelectedModel: (value: string) => void;
  agentPrompt: string;
  setAgentPrompt: (value: string) => void;
  loadModels: () => void;
  compact?: boolean;
}) {
  return (
    <div className={props.compact ? "agent-settings compact" : "agent-settings"}>
      <label>
        OpenRouter key
        <input
          value={props.apiKey}
          onChange={(event) => props.setApiKey(event.target.value)}
          type="password"
          placeholder="sk-or-..."
        />
      </label>
      <label>
        Server key password
        <input
          value={props.serverPassword}
          onChange={(event) => props.setServerPassword(event.target.value)}
          type="password"
        />
      </label>
      <button type="button" onClick={props.loadModels}>
        <RefreshCw size={16} /> Load Models
      </button>
      <label>
        Agent
        <select value={props.selectedModel} onChange={(event) => props.setSelectedModel(event.target.value)}>
          {props.models.map((model) => (
            <option key={model.id} value={model.id}>
              {model.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Prompt
        <textarea value={props.agentPrompt} onChange={(event) => props.setAgentPrompt(event.target.value)} />
      </label>
    </div>
  );
}

function Chat(props: {
  room?: RoomState;
  localLog: GameState["log"];
  draft: string;
  setDraft: (value: string) => void;
  sendMessage: () => void;
  online: boolean;
}) {
  const messages = props.online
    ? props.room?.chat.map((entry) => ({ id: entry.id, sender: entry.sender, message: entry.message })) ?? []
    : props.localLog.map((entry, index) => ({ id: String(index), sender: entry.playerId, message: entry.message }));
  return (
    <div className="chat">
      <div className="chat-log">
        {messages.map((message) => (
          <p key={message.id}>
            <strong>{message.sender}</strong> {message.message}
          </p>
        ))}
      </div>
      {props.online && (
        <div className="chat-form">
          <input value={props.draft} onChange={(event) => props.setDraft(event.target.value)} maxLength={500} />
          <button onClick={props.sendMessage}>
            <Send size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

function Panel(props: { title: string; children: React.ReactNode }) {
  return (
    <div className="panel">
      <h2>{props.title}</h2>
      {props.children}
    </div>
  );
}

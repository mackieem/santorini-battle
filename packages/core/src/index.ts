export type PlayerId = "blue" | "white";
export type WorkerId = "blue-1" | "blue-2" | "white-1" | "white-2";

export type Position = {
  x: number;
  y: number;
};

export type Cell = {
  level: 0 | 1 | 2 | 3;
  domed: boolean;
  workerId?: WorkerId;
};

export type Phase = "setup" | "move" | "build" | "game-over";

export type Worker = {
  id: WorkerId;
  playerId: PlayerId;
  position?: Position;
};

export type GameState = {
  board: Cell[][];
  workers: Record<WorkerId, Worker>;
  currentPlayer: PlayerId;
  phase: Phase;
  setupRemaining: WorkerId[];
  activeWorkerId?: WorkerId;
  winner?: PlayerId;
  turn: number;
  log: GameLogEntry[];
};

export type GameLogEntry = {
  turn: number;
  playerId: PlayerId;
  message: string;
};

export type CompleteMove = {
  workerId: WorkerId;
  moveTo: Position;
  buildAt: Position;
};

export type RulesResult<T = GameState> =
  | { ok: true; state: T }
  | { ok: false; error: string };

const BOARD_SIZE = 5;
const PLAYERS: PlayerId[] = ["blue", "white"];

export function createGame(): GameState {
  return {
    board: Array.from({ length: BOARD_SIZE }, () =>
      Array.from({ length: BOARD_SIZE }, () => ({ level: 0, domed: false })),
    ),
    workers: {
      "blue-1": { id: "blue-1", playerId: "blue" },
      "blue-2": { id: "blue-2", playerId: "blue" },
      "white-1": { id: "white-1", playerId: "white" },
      "white-2": { id: "white-2", playerId: "white" },
    },
    currentPlayer: "blue",
    phase: "setup",
    setupRemaining: ["blue-1", "blue-2", "white-1", "white-2"],
    turn: 1,
    log: [],
  };
}

export function placeWorker(state: GameState, workerId: WorkerId, position: Position): RulesResult {
  if (state.phase !== "setup") return fail("Workers can only be placed during setup.");
  const worker = state.workers[workerId];
  if (!worker) return fail("Unknown worker.");
  if (state.setupRemaining[0] !== workerId) return fail(`Expected ${state.setupRemaining[0]} to be placed next.`);
  if (!isInside(position)) return fail("Placement is outside the board.");
  const target = getCell(state, position);
  if (target.workerId) return fail("That space is already occupied.");

  const next = cloneState(state);
  next.board[position.y][position.x].workerId = workerId;
  next.workers[workerId].position = position;
  next.setupRemaining = next.setupRemaining.slice(1);
  next.log.push({
    turn: next.turn,
    playerId: worker.playerId,
    message: `${workerId} placed at ${formatPosition(position)}.`,
  });

  if (next.setupRemaining.length === 0) {
    next.phase = "move";
    next.currentPlayer = "blue";
  } else {
    next.currentPlayer = next.workers[next.setupRemaining[0]].playerId;
  }

  return ok(next);
}

export function selectWorker(state: GameState, workerId: WorkerId): RulesResult {
  if (state.phase !== "move") return fail("Select a worker during the move phase.");
  const worker = state.workers[workerId];
  if (!worker.position) return fail("That worker is not on the board.");
  if (worker.playerId !== state.currentPlayer) return fail("That worker does not belong to the current player.");
  if (legalMovesForWorker(state, workerId).length === 0) return fail("That worker has no legal moves.");

  const next = cloneState(state);
  next.activeWorkerId = workerId;
  return ok(next);
}

export function moveWorker(state: GameState, workerId: WorkerId, to: Position): RulesResult {
  if (state.phase !== "move") return fail("Workers can only move during the move phase.");
  const worker = state.workers[workerId];
  if (!worker.position) return fail("That worker is not on the board.");
  if (worker.playerId !== state.currentPlayer) return fail("That worker does not belong to the current player.");

  const validation = validateMove(state, workerId, to);
  if (!validation.ok) return validation;

  const from = worker.position;
  const next = cloneState(state);
  next.board[from.y][from.x].workerId = undefined;
  next.board[to.y][to.x].workerId = workerId;
  next.workers[workerId].position = to;
  next.activeWorkerId = workerId;
  next.log.push({
    turn: next.turn,
    playerId: worker.playerId,
    message: `${workerId} moved from ${formatPosition(from)} to ${formatPosition(to)}.`,
  });

  if (getCell(state, from).level < 3 && getCell(state, to).level === 3) {
    next.phase = "game-over";
    next.winner = worker.playerId;
    next.log.push({ turn: next.turn, playerId: worker.playerId, message: `${worker.playerId} wins.` });
  } else {
    next.phase = "build";
  }

  return ok(next);
}

export function buildAt(state: GameState, position: Position): RulesResult {
  if (state.phase !== "build") return fail("Builds can only happen during the build phase.");
  if (!state.activeWorkerId) return fail("No worker has moved this turn.");

  const worker = state.workers[state.activeWorkerId];
  if (!worker.position) return fail("Active worker is not on the board.");

  const validation = validateBuild(state, worker.position, position);
  if (!validation.ok) return validation;

  const next = cloneState(state);
  const cell = next.board[position.y][position.x];
  if (cell.level === 3) {
    cell.domed = true;
  } else {
    cell.level = (cell.level + 1) as Cell["level"];
  }

  next.log.push({
    turn: next.turn,
    playerId: worker.playerId,
    message: `${worker.id} built at ${formatPosition(position)}.`,
  });
  next.currentPlayer = otherPlayer(next.currentPlayer);
  next.phase = "move";
  next.activeWorkerId = undefined;
  next.turn += 1;

  if (allWorkersBlocked(next, next.currentPlayer)) {
    next.phase = "game-over";
    next.winner = otherPlayer(next.currentPlayer);
    next.log.push({
      turn: next.turn,
      playerId: next.winner,
      message: `${next.currentPlayer} has no legal moves. ${next.winner} wins.`,
    });
  }

  return ok(next);
}

export function applyCompleteMove(state: GameState, move: CompleteMove): RulesResult {
  const moved = moveWorker(state, move.workerId, move.moveTo);
  if (!moved.ok) return moved;
  if (moved.state.phase === "game-over") return moved;
  return buildAt(moved.state, move.buildAt);
}

export function legalCompleteMoves(state: GameState, playerId = state.currentPlayer): CompleteMove[] {
  if (state.phase !== "move" || state.currentPlayer !== playerId) return [];
  return Object.values(state.workers)
    .filter((worker) => worker.playerId === playerId && worker.position)
    .flatMap((worker) =>
      legalMovesForWorker(state, worker.id).flatMap((moveTo) => {
        const moved = moveWorker(state, worker.id, moveTo);
        if (!moved.ok || moved.state.phase === "game-over") {
          return [{ workerId: worker.id, moveTo, buildAt: moveTo }];
        }
        return legalBuildsFrom(moved.state, moveTo).map((buildAtPosition) => ({
          workerId: worker.id,
          moveTo,
          buildAt: buildAtPosition,
        }));
      }),
    );
}

export function legalMovesForWorker(state: GameState, workerId: WorkerId): Position[] {
  const worker = state.workers[workerId];
  if (!worker.position) return [];
  return adjacentPositions(worker.position).filter((position) => validateMove(state, workerId, position).ok);
}

export function legalBuildsFrom(state: GameState, workerPosition: Position): Position[] {
  return adjacentPositions(workerPosition).filter((position) => validateBuild(state, workerPosition, position).ok);
}

export function serializeForPrompt(state: GameState): string {
  const rows = state.board
    .map((row, y) =>
      row
        .map((cell, x) => {
          const worker = cell.workerId ? `:${cell.workerId}` : "";
          const dome = cell.domed ? "D" : "";
          return `${x},${y}=L${cell.level}${dome}${worker}`;
        })
        .join(" | "),
    )
    .join("\n");

  return [
    `Phase: ${state.phase}`,
    `Turn: ${state.turn}`,
    `Current player: ${state.currentPlayer}`,
    "Board:",
    rows,
  ].join("\n");
}

function validateMove(state: GameState, workerId: WorkerId, to: Position): RulesResult<undefined> {
  const worker = state.workers[workerId];
  if (!worker.position) return fail("That worker is not on the board.");
  if (!isInside(to)) return fail("Move is outside the board.");
  if (!isAdjacent(worker.position, to)) return fail("Move must be to an adjacent space.");

  const fromCell = getCell(state, worker.position);
  const toCell = getCell(state, to);
  if (toCell.workerId) return fail("Move target is occupied.");
  if (toCell.domed) return fail("Move target has a dome.");
  if (toCell.level > fromCell.level + 1) return fail("Workers cannot climb more than one level.");
  return ok(undefined);
}

function validateBuild(state: GameState, workerPosition: Position, buildPosition: Position): RulesResult<undefined> {
  if (!isInside(buildPosition)) return fail("Build is outside the board.");
  if (!isAdjacent(workerPosition, buildPosition)) return fail("Build must be adjacent to the moved worker.");
  const target = getCell(state, buildPosition);
  if (target.workerId) return fail("Cannot build on an occupied space.");
  if (target.domed) return fail("Cannot build on a dome.");
  return ok(undefined);
}

function adjacentPositions(position: Position): Position[] {
  const positions: Position[] = [];
  for (let y = position.y - 1; y <= position.y + 1; y += 1) {
    for (let x = position.x - 1; x <= position.x + 1; x += 1) {
      if (x === position.x && y === position.y) continue;
      const next = { x, y };
      if (isInside(next)) positions.push(next);
    }
  }
  return positions;
}

function allWorkersBlocked(state: GameState, playerId: PlayerId): boolean {
  return Object.values(state.workers)
    .filter((worker) => worker.playerId === playerId)
    .every((worker) => legalMovesForWorker(state, worker.id).length === 0);
}

function cloneState(state: GameState): GameState {
  return structuredClone(state) as GameState;
}

function getCell(state: GameState, position: Position): Cell {
  return state.board[position.y][position.x];
}

function isInside(position: Position): boolean {
  return position.x >= 0 && position.x < BOARD_SIZE && position.y >= 0 && position.y < BOARD_SIZE;
}

function isAdjacent(a: Position, b: Position): boolean {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;
}

function otherPlayer(playerId: PlayerId): PlayerId {
  return PLAYERS.find((candidate) => candidate !== playerId) ?? "blue";
}

function formatPosition(position: Position): string {
  return `(${position.x},${position.y})`;
}

function ok<T>(state: T): RulesResult<T> {
  return { ok: true, state };
}

function fail(error: string): RulesResult<never> {
  return { ok: false, error };
}

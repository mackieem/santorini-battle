import { describe, expect, it } from "vitest";
import { applyCompleteMove, createGame, legalCompleteMoves, placeWorker } from "./index";

describe("Santorini rules", () => {
  it("runs setup and a complete move", () => {
    let game = createGame();
    for (const [workerId, position] of [
      ["blue-1", { x: 0, y: 0 }],
      ["blue-2", { x: 1, y: 0 }],
      ["white-1", { x: 4, y: 4 }],
      ["white-2", { x: 3, y: 4 }],
    ] as const) {
      const result = placeWorker(game, workerId, position);
      expect(result.ok).toBe(true);
      if (result.ok) game = result.state;
    }

    expect(game.phase).toBe("move");
    const result = applyCompleteMove(game, {
      workerId: "blue-1",
      moveTo: { x: 0, y: 1 },
      buildAt: { x: 0, y: 0 },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state.board[0][0].level).toBe(1);
      expect(result.state.currentPlayer).toBe("white");
    }
  });

  it("generates legal moves", () => {
    let game = createGame();
    for (const [workerId, position] of [
      ["blue-1", { x: 0, y: 0 }],
      ["blue-2", { x: 1, y: 0 }],
      ["white-1", { x: 4, y: 4 }],
      ["white-2", { x: 3, y: 4 }],
    ] as const) {
      const result = placeWorker(game, workerId, position);
      if (result.ok) game = result.state;
    }

    expect(legalCompleteMoves(game).length).toBeGreaterThan(0);
  });
});

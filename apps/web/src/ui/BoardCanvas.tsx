import { Application, Container, Graphics, Text } from "pixi.js";
import { useEffect, useRef } from "react";
import type { GameState, Position, WorkerId } from "@santorini/core";

type Props = {
  game: GameState;
  selection: { workerId?: WorkerId; moveTo?: Position };
  onCellClick: (position: Position) => void;
};

const tileW = 104;
const tileH = 56;
const levelH = 16;
const origin = { x: 260, y: 70 };

export function BoardCanvas({ game, selection, onCellClick }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<Application>();
  const onClickRef = useRef(onCellClick);
  onClickRef.current = onCellClick;

  useEffect(() => {
    let disposed = false;
    const app = new Application();
    appRef.current = app;
    void app.init({ resizeTo: hostRef.current!, backgroundAlpha: 0, antialias: true }).then(() => {
      if (disposed || !hostRef.current) return;
      hostRef.current.appendChild(app.canvas);
    });

    return () => {
      disposed = true;
      app.destroy(true);
      appRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const app = appRef.current;
    if (!app) return;
    app.stage.removeChildren();
    const board = new Container();
    app.stage.addChild(board);

    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        drawCell(board, game, { x, y }, selection, onClickRef.current);
      }
    }
  }, [game, selection]);

  return <div className="board-canvas" ref={hostRef} />;
}

function drawCell(
  board: Container,
  game: GameState,
  position: Position,
  selection: Props["selection"],
  onCellClick: (position: Position) => void,
) {
  const cell = game.board[position.y][position.x];
  const center = iso(position.x, position.y);
  const baseY = center.y - cell.level * levelH;
  const selected =
    selection.moveTo?.x === position.x && selection.moveTo.y === position.y
      ? 0x2d8f76
      : selection.workerId && cell.workerId === selection.workerId
        ? 0xf1c453
        : 0xdcc9a3;

  for (let level = 0; level <= cell.level; level += 1) {
    const y = center.y - level * levelH;
    const block = new Graphics()
      .poly([center.x, y - tileH / 2, center.x + tileW / 2, y, center.x, y + tileH / 2, center.x - tileW / 2, y])
      .fill(level === cell.level ? selected : 0xb8a27f)
      .stroke({ color: 0x6e6252, width: 2 });
    block.eventMode = "static";
    block.cursor = "pointer";
    block.on("pointertap", () => onCellClick(position));
    board.addChild(block);
  }

  if (cell.domed) {
    const dome = new Graphics().circle(center.x, baseY - 16, 22).fill(0x4d9fd6).stroke({ color: 0x236187, width: 2 });
    dome.eventMode = "static";
    dome.cursor = "pointer";
    dome.on("pointertap", () => onCellClick(position));
    board.addChild(dome);
  }

  if (cell.workerId) {
    const isBlue = cell.workerId.startsWith("blue");
    const worker = new Graphics()
      .circle(center.x, baseY - 18, 18)
      .fill(isBlue ? 0x326bd8 : 0xf5f2e9)
      .stroke({ color: isBlue ? 0x18315f : 0x7e786f, width: 3 });
    worker.eventMode = "static";
    worker.cursor = "pointer";
    worker.on("pointertap", () => onCellClick(position));
    board.addChild(worker);
  }

  const label = new Text({
    text: `${position.x},${position.y}`,
    style: { fill: 0x4e463d, fontSize: 12, fontFamily: "Arial" },
  });
  label.x = center.x - 12;
  label.y = center.y + tileH / 2 - 8;
  board.addChild(label);
}

function iso(x: number, y: number): Position {
  return {
    x: origin.x + (x - y) * (tileW / 2),
    y: origin.y + (x + y) * (tileH / 2),
  };
}

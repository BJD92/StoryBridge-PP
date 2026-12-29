import { Chess } from "./vendor/chess/chess.mjs";

export const LESSONS = {
  pawn: {title: "Pawn", prompt: "Move the pawn two squares forward from its starting square. Where does it land?",
    fen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", from: "e2", to: "e4"},
  knight: {title: "Knight", prompt: "Move the knight to C3. Knights move in an L shape and can jump over pieces.",
    fen: "4k3/8/8/8/8/8/8/1N2K3 w - - 0 1", from: "b1", to: "c3"},
  bishop: {title: "Bishop", prompt: "Move the bishop to H6. Bishops travel diagonally along clear squares.",
    fen: "4k3/8/8/8/8/8/8/2B1K3 w - - 0 1", from: "c1", to: "h6"},
  rook: {title: "Rook", prompt: "Move the rook to H8. Rooks travel in straight lines along clear squares.",
    fen: "4k3/8/8/8/8/8/8/4K2R w - - 0 1", from: "h1", to: "h8"},
  queen: {title: "Queen", prompt: "Move the queen to H5. Queens can travel diagonally or in straight lines.",
    fen: "4k3/8/8/8/8/8/8/3QK3 w - - 0 1", from: "d1", to: "h5"},
  king: {title: "King", prompt: "Move the king one square forward. Kings cannot move into check.",
    fen: "4k3/8/8/8/8/8/8/4K3 w - - 0 1", from: "e1", to: "e2"}
};

export function practiceEngine(lesson) {
  if (!Object.hasOwn(LESSONS, lesson)) throw new Error("Unknown Chess lesson.");
  return new Chess(LESSONS[lesson].fen);
}

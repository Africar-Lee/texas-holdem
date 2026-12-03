import type { AckCode } from "@holdem/shared";

/**
 * An error that carries a machine-readable code back to the client in the ack,
 * so the client can tell "your view was outdated" apart from a real rule violation.
 */
export class GameError extends Error {
  constructor(
    public readonly code: AckCode,
    message: string,
  ) {
    super(message);
    this.name = "GameError";
  }
}

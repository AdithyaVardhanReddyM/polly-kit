import { INPUT_RATE, pcmBytes, silence } from "./pcm.ts";

/** A push-to-talk turn shorter than this is a tap. */
export const MIN_TURN_SECONDS = 0.3;
/** Silence added to a tap. Gemini Live closes the session (1007 "No audio present in the turn") on a turn with no audio. */
export const TAP_PAD_SECONDS = 0.2;

/** Counts the audio of one push-to-talk turn and says what padding it needs at the end. */
export class TurnAudio {
  private bytes = 0;

  start(): void {
    this.bytes = 0;
  }

  add(byteLength: number): void {
    this.bytes += byteLength;
  }

  seconds(): number {
    return this.bytes / 2 / INPUT_RATE;
  }

  /** Silence to send before the turn ends: empty unless the turn was a tap. */
  padding(): Uint8Array {
    return this.bytes < pcmBytes(MIN_TURN_SECONDS, INPUT_RATE) ? silence(TAP_PAD_SECONDS, INPUT_RATE) : new Uint8Array(0);
  }
}

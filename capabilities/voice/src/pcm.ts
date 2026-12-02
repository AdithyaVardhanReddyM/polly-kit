// Audio format helpers. Pure, no Node or DOM APIs, so the page and the server share them.
// PCM16 here is always mono, 16-bit little-endian.

export const INPUT_RATE = 16_000; // page -> server
export const OUTPUT_RATE = 24_000; // server -> page

/**
 * A linear resampler that keeps its place across chunks, so a stream cut into any chunk sizes
 * comes out the same as the whole stream at once.
 */
export function createResampler(inRate: number, outRate: number): (input: Float32Array) => Float32Array {
  const step = inRate / outRate;
  // Position of the next output sample, in input samples, from the start of the next chunk.
  // It can be in [-1, 0): then it falls between the last sample of the previous chunk and the first of this one.
  let pos = 0;
  let last = 0;
  let started = false;
  return (input) => {
    if (!input.length) return new Float32Array(0);
    if (!started) {
      last = input[0]!;
      started = true;
    }
    const out: number[] = [];
    // Interpolating at `pos` needs the sample after floor(pos), so stop one short of the end.
    while (pos <= input.length - 1) {
      const i = Math.floor(pos);
      const a = i < 0 ? last : input[i]!;
      const b = input[i + 1] ?? a;
      out.push(a + (b - a) * (pos - i));
      pos += step;
    }
    pos -= input.length;
    last = input[input.length - 1]!;
    return Float32Array.from(out);
  };
}

export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.byteLength >> 1);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}

export function floatToPcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(i * 2, Math.round(v < 0 ? v * 32768 : v * 32767), true);
  }
  return out;
}

/** PCM16 bytes at `inRate` to PCM16 bytes at `outRate`, stateful across chunks. */
export function createPcm16Resampler(inRate: number, outRate: number): (pcm: Uint8Array) => Uint8Array {
  const resample = createResampler(inRate, outRate);
  return (pcm) => floatToPcm16(resample(pcm16ToFloat(pcm)));
}

/** Byte length of `seconds` of PCM16 at `rate` (always even). */
export function pcmBytes(seconds: number, rate: number): number {
  return Math.round(seconds * rate) * 2;
}

export function silence(seconds: number, rate: number): Uint8Array {
  return new Uint8Array(pcmBytes(seconds, rate));
}

/** A soft sine tone with short fades, as PCM16. */
export function tone(seconds: number, rate = OUTPUT_RATE, hz = 440, gain = 0.2): Uint8Array {
  const n = Math.round(seconds * rate);
  const fade = Math.min(n / 2, Math.round(0.02 * rate));
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    s[i] = Math.sin((2 * Math.PI * hz * i) / rate) * gain * env;
  }
  return floatToPcm16(s);
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

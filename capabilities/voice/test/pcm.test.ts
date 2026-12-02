import { describe, expect, it } from "vitest";
import { createPcm16Resampler, createResampler, floatToPcm16, pcm16ToFloat } from "../src/pcm.ts";

const sine = (n: number, rate: number, hz: number) =>
  Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
const crossings = (s: Float32Array) => {
  let c = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1]! < 0 !== s[i]! < 0) c++;
  return c;
};

describe("resampler", () => {
  it("turns 16 kHz into 24 kHz at the right length and pitch", () => {
    const input = sine(16000, 16000, 300);
    const out = createResampler(16000, 24000)(input);
    expect(Math.abs(out.length - 24000)).toBeLessThanOrEqual(2);
    expect(Math.abs(crossings(out) - crossings(input))).toBeLessThanOrEqual(2);
  });

  it("gives the same samples whatever the chunk sizes", () => {
    const input = sine(4801, 16000, 440);
    const whole = createResampler(16000, 24000)(input);
    const chunked = createResampler(16000, 24000);
    const parts: number[] = [];
    let i = 0;
    for (const size of [1, 7, 160, 333, 1000, 3300]) {
      parts.push(...chunked(input.subarray(i, i + size)));
      i += size;
    }
    expect(parts.length).toBe(whole.length);
    parts.forEach((v, k) => expect(v).toBeCloseTo(whole[k]!, 5));
  });

  it("downsamples 48 kHz mic audio to 16 kHz", () => {
    const out = createResampler(48000, 16000)(sine(4800, 48000, 200));
    expect(Math.abs(out.length - 1600)).toBeLessThanOrEqual(1);
  });

  it("round-trips PCM16 and resamples PCM16 bytes", () => {
    const pcm = floatToPcm16(Float32Array.from([0, 0.5, -0.5, 1, -1]));
    expect(Array.from(pcm16ToFloat(pcm)).map((v) => Math.round(v * 100) / 100)).toEqual([0, 0.5, -0.5, 1, -1]);
    const up = createPcm16Resampler(16000, 24000)(new Uint8Array(3200)); // 0.1 s
    expect(up.byteLength % 2).toBe(0);
    expect(Math.abs(up.byteLength / 2 - 2400)).toBeLessThanOrEqual(2);
  });
});

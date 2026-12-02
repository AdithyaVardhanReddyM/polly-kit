// Browser audio for the voice panel: mic -> 16 kHz PCM16 frames, and 24 kHz PCM16 playback.

import { INPUT_RATE, OUTPUT_RATE, createResampler, floatToPcm16, pcm16ToFloat } from "../src/pcm.ts";

// Posts raw mic blocks to the page; resampling happens there.
const WORKLET = `
class PkMic extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("pk-mic", PkMic);
`;

/** About 40 ms of 16 kHz audio per frame, so the socket is not flooded with 3 ms blocks. */
const FRAME_SAMPLES = 640;

export interface VoiceAudio {
  /** Mic frames flow to `onFrame` only while sending. Turning it off flushes the last part frame. */
  setSending(on: boolean): void;
  play(pcm24k: ArrayBuffer): void;
  /** Drop queued speech (the user started talking). */
  flush(): void;
  stop(): void;
}

export async function startAudio(onFrame: (pcm16k: ArrayBuffer) => void): Promise<VoiceAudio> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This view cannot use the microphone.");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const ctx = new AudioContext();
  const downsample = createResampler(ctx.sampleRate, INPUT_RATE);
  let sending = false;
  let pending: Float32Array[] = [];
  let pendingLen = 0;
  let playAt = 0;
  const playing = new Set<AudioBufferSourceNode>();

  const emit = () => {
    if (!pendingLen) return;
    const all = new Float32Array(pendingLen);
    let o = 0;
    for (const p of pending) {
      all.set(p, o);
      o += p.length;
    }
    pending = [];
    pendingLen = 0;
    onFrame(floatToPcm16(all).buffer as ArrayBuffer);
  };

  const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
  await ctx.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const mic = new AudioWorkletNode(ctx, "pk-mic");
  mic.port.onmessage = (m: MessageEvent<Float32Array>) => {
    // Always resample, so the resampler keeps its place; only keep the output while sending.
    const s = downsample(m.data);
    if (!sending || !s.length) return;
    pending.push(s);
    pendingLen += s.length;
    if (pendingLen >= FRAME_SAMPLES) emit();
  };
  ctx.createMediaStreamSource(stream).connect(mic);
  // The worklet has no output; a muted route to the destination keeps it running on every browser.
  const sink = ctx.createGain();
  sink.gain.value = 0;
  mic.connect(sink).connect(ctx.destination);
  if (ctx.state === "suspended") await ctx.resume();

  const flush = () => {
    playing.forEach((n) => n.stop());
    playing.clear();
    playAt = 0;
  };

  return {
    setSending(on) {
      if (!on && sending) emit();
      sending = on;
    },
    play(bytes) {
      const samples = pcm16ToFloat(new Uint8Array(bytes));
      if (!samples.length) return;
      const buf = ctx.createBuffer(1, samples.length, OUTPUT_RATE);
      buf.getChannelData(0).set(samples);
      const node = ctx.createBufferSource();
      node.buffer = buf;
      node.connect(ctx.destination);
      // Chunks play back to back, with a little lead so the first is not clipped.
      playAt = Math.max(playAt, ctx.currentTime + 0.04);
      node.start(playAt);
      playAt += buf.duration;
      playing.add(node);
      node.onended = () => playing.delete(node);
    },
    flush,
    stop() {
      flush();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

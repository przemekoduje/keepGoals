/**
 * Dwukierunkowy silnik audio PCM dla Gemini 4 Live API:
 * - Wejście (mikrofon): resampling do 16 kHz, 16-bit LE mono PCM (AudioWorklet z fallbackiem ScriptProcessor)
 * - Wyjście (głos Gemini): płynne odtwarzanie 24 kHz, 16-bit LE mono PCM z natychmiastowym barge-in (clearPlaybackQueue)
 */

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;

const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._targetChunkSize = 1600; // ~100ms @ 16kHz
    this._ratio = sampleRate / 16000;
    this._pos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;
    const channel = input[0];

    let sumSq = 0;
    for (let i = 0; i < channel.length; i++) {
      sumSq += channel[i] * channel[i];
    }
    const rms = Math.sqrt(sumSq / channel.length);

    // Prosty resampling liniowy z natywnej częstotliwości (np. 48kHz / 44.1kHz) do 16kHz
    while (this._pos < channel.length) {
      const idx = Math.floor(this._pos);
      const frac = this._pos - idx;
      const s0 = channel[idx] || 0;
      const s1 = channel[idx + 1] !== undefined ? channel[idx + 1] : s0;
      const sample = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this._buffer.push(clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767));
      this._pos += this._ratio;
    }
    this._pos -= channel.length;

    while (this._buffer.length >= this._targetChunkSize) {
      const chunk = this._buffer.splice(0, this._targetChunkSize);
      const int16 = new Int16Array(chunk);
      this.port.postMessage({ pcm: int16.buffer, rms }, [int16.buffer]);
    }
    return true;
  }
}
registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
`;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

export class LiveAudioEngine {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private aiBusGain: GainNode | null = null;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private recordMicSource: MediaStreamAudioSourceNode | null = null;
  private workletUrl: string | null = null;

  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextStartTime = 0;
  private isMicMuted = false;
  private isSpeakerMuted = false;
  private isSpeaking = false;

  private onAudioChunk?: (base64Pcm16k: string) => void;
  private onMicLevel?: (level: number) => void;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(callbacks: {
    onAudioChunk?: (base64Pcm16k: string) => void;
    onMicLevel?: (level: number) => void;
    onSpeakingChange?: (speaking: boolean) => void;
  }) {
    this.onAudioChunk = callbacks.onAudioChunk;
    this.onMicLevel = callbacks.onMicLevel;
    this.onSpeakingChange = callbacks.onSpeakingChange;
  }

  /**
   * Wywołuj bezwarunkowo w bezpośredniej reakcji na gest użytkownika (kliknięcie "Start"),
   * aby iOS Safari i Android Chrome odblokowały AudioContext do odtwarzania głosu AI.
   */
  public async initOutput(): Promise<void> {
    const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!this.outputCtx) {
      try {
        this.outputCtx = new AudioCtxClass({ sampleRate: OUTPUT_SAMPLE_RATE });
      } catch {
        this.outputCtx = new AudioCtxClass();
      }
      this.aiBusGain = this.outputCtx.createGain();
      this.aiBusGain.gain.value = 1;

      this.gainNode = this.outputCtx.createGain();
      this.gainNode.gain.value = this.isSpeakerMuted ? 0 : 1;

      this.aiBusGain.connect(this.gainNode);
      this.gainNode.connect(this.outputCtx.destination);
    }
    if (this.outputCtx.state === "suspended") {
      await this.outputCtx.resume();
    }
  }

  /**
   * Zwraca ścieżkę audio miksującą mikrofon użytkownika + głos Gemini 4 Live
   * na potrzeby archiwalnego nagrania wideo z przeglądu (MediaRecorder).
   */
  public getMixedRecordingAudioTrack(micStream: MediaStream): MediaStreamTrack | null {
    try {
      if (!this.outputCtx || !this.aiBusGain) return null;
      if (typeof this.outputCtx.createMediaStreamDestination !== "function") return null;

      if (!this.recordDest) {
        this.recordDest = this.outputCtx.createMediaStreamDestination();
        this.aiBusGain.connect(this.recordDest);
      }

      if (this.recordMicSource) {
        try {
          this.recordMicSource.disconnect();
        } catch {}
        this.recordMicSource = null;
      }

      const audioTracks = micStream.getAudioTracks();
      if (audioTracks.length > 0) {
        this.recordMicSource = this.outputCtx.createMediaStreamSource(new MediaStream(audioTracks));
        this.recordMicSource.connect(this.recordDest);
      }

      return this.recordDest.stream.getAudioTracks()[0] || null;
    } catch (err) {
      console.warn("Nie udało się utworzyć miksowanej ścieżki audio do nagrania:", err);
      return null;
    }
  }

  /**
   * Uruchamia przechwytywanie mikrofonu ze strumienia MediaStream i streaming 16 kHz PCM.
   */
  public async startMicCapture(stream: MediaStream): Promise<void> {
    this.stopMicCapture();
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      throw new Error("Brak ścieżki mikrofonu w strumieniu mediów.");
    }

    const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
    this.inputCtx = new AudioCtxClass();
    if (this.inputCtx.state === "suspended") {
      await this.inputCtx.resume();
    }

    const audioOnlyStream = new MediaStream(audioTracks);
    this.sourceNode = this.inputCtx.createMediaStreamSource(audioOnlyStream);

    // Preferuj AudioWorklet (niskie opóźnienia, osobny wątek audio)
    if (this.inputCtx.audioWorklet) {
      try {
        const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
        this.workletUrl = URL.createObjectURL(blob);
        await this.inputCtx.audioWorklet.addModule(this.workletUrl);
        this.workletNode = new AudioWorkletNode(this.inputCtx, "pcm-capture-processor");

        this.workletNode.port.onmessage = (event) => {
          const { pcm, rms } = event.data as { pcm: ArrayBuffer; rms: number };
          const level = this.isMicMuted ? 0 : Math.min(100, Math.round(rms * 350));
          this.onMicLevel?.(level);
          if (!this.isMicMuted && pcm) {
            this.onAudioChunk?.(arrayBufferToBase64(pcm));
          }
        };

        // Podłączamy przez cichy GainNode (0), żeby mikrofon nie wracał na głośniki
        const silentGain = this.inputCtx.createGain();
        silentGain.gain.value = 0;
        this.sourceNode.connect(this.workletNode);
        this.workletNode.connect(silentGain);
        silentGain.connect(this.inputCtx.destination);
        return;
      } catch (err) {
        console.warn("AudioWorklet niedostępny, przełączam na ScriptProcessor fallback:", err);
      }
    }

    // Fallback ScriptProcessorNode (starsze przeglądarki mobilne)
    const bufferSize = 4096;
    const ratio = this.inputCtx.sampleRate / INPUT_SAMPLE_RATE;
    this.scriptNode = this.inputCtx.createScriptProcessor(bufferSize, 1, 1);
    this.scriptNode.onaudioprocess = (e) => {
      const inputData = e.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < inputData.length; i++) sumSq += inputData[i] * inputData[i];
      const rms = Math.sqrt(sumSq / inputData.length);
      this.onMicLevel?.(this.isMicMuted ? 0 : Math.min(100, Math.round(rms * 350)));

      if (this.isMicMuted) return;

      const outLen = Math.floor(inputData.length / ratio);
      const int16 = new Int16Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const srcIdx = Math.min(inputData.length - 1, Math.floor(i * ratio));
        const s = Math.max(-1, Math.min(1, inputData[srcIdx]));
        int16[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
      }
      this.onAudioChunk?.(arrayBufferToBase64(int16.buffer));
    };

    const silentGain = this.inputCtx.createGain();
    silentGain.gain.value = 0;
    this.sourceNode.connect(this.scriptNode);
    this.scriptNode.connect(silentGain);
    silentGain.connect(this.inputCtx.destination);
  }

  /**
   * Kolejkuje i odtwarza przychodzący fragment głosu Gemini (24 kHz 16-bit LE mono PCM).
   */
  public enqueuePcm24k(base64Pcm: string): void {
    if (!this.outputCtx || !this.aiBusGain) return;
    if (this.outputCtx.state === "suspended") {
      this.outputCtx.resume().catch(() => {});
    }

    const int16 = base64ToInt16Array(base64Pcm);
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = this.outputCtx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    audioBuffer.copyToChannel(float32, 0);

    const source = this.outputCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.aiBusGain);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    if (!this.isSpeaking) {
      this.isSpeaking = true;
      this.onSpeakingChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.isSpeaking) {
        this.isSpeaking = false;
        this.onSpeakingChange?.(false);
      }
    };

    source.start(startAt);
  }

  /**
   * Natychmiast przerywa odtwarzanie głosu AI (barge-in gdy użytkownik zacznie mówić).
   */
  public clearPlaybackQueue(): void {
    this.activeSources.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    });
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
    if (this.isSpeaking) {
      this.isSpeaking = false;
      this.onSpeakingChange?.(false);
    }
  }

  public setMicMuted(muted: boolean): void {
    this.isMicMuted = muted;
    if (muted) this.onMicLevel?.(0);
  }

  public setSpeakerMuted(muted: boolean): void {
    this.isSpeakerMuted = muted;
    if (this.gainNode && this.outputCtx) {
      this.gainNode.gain.setValueAtTime(muted ? 0 : 1, this.outputCtx.currentTime);
    }
  }

  public stopMicCapture(): void {
    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {}
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.onaudioprocess = null;
        this.scriptNode.disconnect();
      } catch {}
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {}
      this.sourceNode = null;
    }
    if (this.inputCtx) {
      this.inputCtx.close().catch(() => {});
      this.inputCtx = null;
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    this.onMicLevel?.(0);
  }

  public destroy(): void {
    this.stopMicCapture();
    this.clearPlaybackQueue();
    if (this.recordMicSource) {
      try {
        this.recordMicSource.disconnect();
      } catch {}
      this.recordMicSource = null;
    }
    this.recordDest = null;
    this.aiBusGain = null;
    if (this.outputCtx) {
      this.outputCtx.close().catch(() => {});
      this.outputCtx = null;
      this.gainNode = null;
    }
  }
}

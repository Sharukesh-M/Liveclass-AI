import { useCallback, useRef, useState } from 'react';

function encodeWavPcm16(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([view], { type: 'audio/wav' });
}

function downsampleTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === 16000) return input;
  const ratio = inputSampleRate / 16000;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    result[i] = count > 0 ? sum / count : input[Math.min(input.length - 1, start)];
  }
  return result;
}

export interface ChunkPayload {
  chunkIndex: number;
  startSec: number;
  endSec: number;
  wavBlob: Blob;
}

export function useWavRecorder() {
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [volumeLevel, setVolumeLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const ownsTracksRef = useRef(true);
  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const procRef = useRef<ScriptProcessorNode | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const sampleBufRef = useRef<number[]>([]);
  const chunkIndexRef = useRef(0);
  const elapsedSecRef = useRef(0);
  const pausedRef = useRef(false);

  const stop = useCallback(() => {
    if (watchdogRef.current !== null) {
      window.clearInterval(watchdogRef.current);
      watchdogRef.current = null;
    }
    procRef.current?.disconnect();
    sourceRef.current?.disconnect();
    ctxRef.current?.close().catch(() => {});
    if (ownsTracksRef.current) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    }
    procRef.current = null;
    sourceRef.current = null;
    ctxRef.current = null;
    streamRef.current = null;
    ownsTracksRef.current = true;
    sampleBufRef.current = [];
    setRecording(false);
    setPaused(false);
    setVolumeLevel(0);
  }, []);

  const pause = useCallback(() => {
    pausedRef.current = true;
    setPaused(true);
  }, []);

  const resume = useCallback(() => {
    pausedRef.current = false;
    setPaused(false);
  }, []);

  const attachMediaStream = useCallback(
    async (
      stream: MediaStream,
      onChunk: (chunk: ChunkPayload) => void,
      options?: {
        chunkDurationSec?: number;
        overlapSec?: number;
        ownsTracks?: boolean;
        initialChunkIndex?: number;
        initialElapsedSec?: number;
        onStreamEnded?: (reason: string) => void;
      },
    ) => {
      // Ensure any prior local/remote mic capture stops so two inputs are never mixed accidentally
      if (watchdogRef.current !== null) {
        window.clearInterval(watchdogRef.current);
        watchdogRef.current = null;
      }
      procRef.current?.disconnect();
      sourceRef.current?.disconnect();
      ctxRef.current?.close().catch(() => {});
      if (ownsTracksRef.current) {
        streamRef.current?.getTracks().forEach((t) => t.stop());
      }

      const chunkSec = options?.chunkDurationSec ?? 10;
      const overlapSec = options?.overlapSec ?? 2;
      const stepSec = Math.max(2, chunkSec - overlapSec);
      const targetChunkSamples = chunkSec * 16000;
      const stepSamples = stepSec * 16000;

      const ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      // Connect through zero-gain node so Electron keeps onaudioprocess active with zero speaker feedback
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      sampleBufRef.current = [];
      chunkIndexRef.current = Math.max(0, options?.initialChunkIndex ?? chunkIndexRef.current);
      elapsedSecRef.current = Math.max(0, options?.initialElapsedSec ?? elapsedSecRef.current);
      pausedRef.current = false;

      processor.onaudioprocess = (ev) => {
        if (pausedRef.current) return;
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          sumSq += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSq / input.length);
        setVolumeLevel(Math.min(1, rms * 6.5));

        const down = downsampleTo16k(input, ctx.sampleRate);
        for (let i = 0; i < down.length; i++) {
          sampleBufRef.current.push(down[i]);
        }

        if (sampleBufRef.current.length >= targetChunkSamples) {
          const slice = new Float32Array(sampleBufRef.current.slice(0, targetChunkSamples));
          sampleBufRef.current = sampleBufRef.current.slice(stepSamples);
          const idx = chunkIndexRef.current++;
          const startSec = elapsedSecRef.current;
          const endSec = startSec + chunkSec;
          elapsedSecRef.current += stepSec;
          onChunk({
            chunkIndex: idx,
            startSec,
            endSec,
            wavBlob: encodeWavPcm16(slice, 16000),
          });
        }
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          setError('Microphone stream ended.');
          options?.onStreamEnded?.('Microphone stream ended — click Start Mic to resume.');
        };
      });

      watchdogRef.current = window.setInterval(() => {
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
      }, 1000);

      streamRef.current = stream;
      ownsTracksRef.current = options?.ownsTracks ?? true;
      ctxRef.current = ctx;
      sourceRef.current = source;
      procRef.current = processor;
      setRecording(true);
      setPaused(false);
    },
    [],
  );

  const start = useCallback(
    async (
      onChunk: (chunk: ChunkPayload) => void,
      options?: {
        chunkDurationSec?: number;
        overlapSec?: number;
        deviceId?: string;
        initialChunkIndex?: number;
        initialElapsedSec?: number;
        onStreamEnded?: (reason: string) => void;
      },
    ) => {
      setError(null);
      try {
        const hasSpecificDevice =
          Boolean(options?.deviceId) &&
          options?.deviceId !== 'default' &&
          options?.deviceId !== 'browser_mic';
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(hasSpecificDevice ? { deviceId: { exact: options!.deviceId } } : {}),
        };

        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        await attachMediaStream(stream, onChunk, { ...options, ownsTracks: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to access microphone.';
        setError(msg);
        throw err;
      }
    },
    [attachMediaStream],
  );

  const startFromStream = useCallback(
    async (
      remoteStream: MediaStream,
      onChunk: (chunk: ChunkPayload) => void,
      options?: {
        chunkDurationSec?: number;
        overlapSec?: number;
        initialChunkIndex?: number;
        initialElapsedSec?: number;
        onStreamEnded?: (reason: string) => void;
      },
    ) => {
      setError(null);
      try {
        await attachMediaStream(remoteStream, onChunk, { ...options, ownsTracks: false });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to attach wireless audio stream.';
        setError(msg);
        throw err;
      }
    },
    [attachMediaStream],
  );

  const recordOneShot = useCallback(
    async (durationMs = 3000, existingStream?: MediaStream | null): Promise<Blob> => {
      const owns = !existingStream;
      const stream = existingStream || (await navigator.mediaDevices.getUserMedia({ audio: true }));
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const captured: number[] = [];

      processor.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        setVolumeLevel(Math.min(1, Math.sqrt(sumSq / input.length) * 6.5));
        const down = downsampleTo16k(input, ctx.sampleRate);
        for (let i = 0; i < down.length; i++) captured.push(down[i]);
      };

      source.connect(processor);
      processor.connect(ctx.destination);

      await new Promise((resolve) => setTimeout(resolve, durationMs));
      processor.disconnect();
      ctx.close().catch(() => {});
      if (owns) {
        stream.getTracks().forEach((t) => t.stop());
      }
      setVolumeLevel(0);

      return encodeWavPcm16(new Float32Array(captured), 16000);
    },
    [],
  );

  return {
    recording,
    paused,
    volumeLevel,
    error,
    start,
    startFromStream,
    stop,
    pause,
    resume,
    recordOneShot,
  };
}

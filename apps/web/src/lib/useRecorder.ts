import { useCallback, useEffect, useRef, useState } from 'react';
import { chooseRecordingFormat } from './audio';

export type RecorderStatus = 'idle' | 'requesting' | 'recording' | 'stopping' | 'ready' | 'error';
const MAX_RECORDING_MS = 120_000;

export function useRecorder() {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const contextRef = useRef<AudioContext | null>(null);
  const animationRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const mountedRef = useRef(true);

  const cleanupMedia = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    animationRef.current = null;
    timerRef.current = null;
    if (contextRef.current && contextRef.current.state !== 'closed') void contextRef.current.close();
    contextRef.current = null;
    setLevel(0);
  }, []);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder?.state === 'recording') {
      setStatus('stopping');
      recorder.stop();
    }
  }, []);

  const start = useCallback(async () => {
    setError(null);
    setBlob(null);
    setElapsedMs(0);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('error');
      setError('当前浏览器不支持录音，请改用文字作答或使用最新版浏览器。');
      return;
    }
    const format = chooseRecordingFormat(MediaRecorder.isTypeSupported.bind(MediaRecorder));
    if (!format) {
      setStatus('error');
      setError('当前浏览器没有可用的 WebM/Opus 或 MP4 录音格式，请改用文字作答。');
      return;
    }
    setStatus('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      if (!mountedRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream, { mimeType: format.mimeType, audioBitsPerSecond: 128_000 });
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onerror = () => {
        if (!mountedRef.current) return;
        setStatus('error');
        setError('录音过程中断，请重试或改用文字作答。');
        cleanupMedia();
      };
      recorder.onstop = () => {
        const audio = new Blob(chunksRef.current, { type: recorder.mimeType || format.mimeType });
        cleanupMedia();
        if (!mountedRef.current) return;
        if (!audio.size) {
          setStatus('error');
          setError('没有录到声音，请检查麦克风后重试。');
          return;
        }
        setBlob(audio);
        setStatus('ready');
      };

      const AudioContextConstructor = window.AudioContext;
      const context = new AudioContextConstructor();
      contextRef.current = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.75;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const updateLevel = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) { const normalized = (sample - 128) / 128; sum += normalized * normalized; }
        if (mountedRef.current) setLevel(Math.min(1, Math.sqrt(sum / samples.length) * 4));
        animationRef.current = requestAnimationFrame(updateLevel);
      };
      updateLevel();

      startedAtRef.current = Date.now();
      recorder.start(250);
      setStatus('recording');
      timerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedAtRef.current;
        setElapsedMs(Math.min(MAX_RECORDING_MS, elapsed));
        if (elapsed >= MAX_RECORDING_MS) stop();
      }, 250);
    } catch (cause) {
      cleanupMedia();
      if (!mountedRef.current) return;
      const denied = cause instanceof DOMException && (cause.name === 'NotAllowedError' || cause.name === 'SecurityError');
      setStatus('error');
      setError(denied ? '未获得麦克风权限。请在浏览器设置中允许访问，或改用文字作答。' : '无法启动麦克风，请检查设备连接后重试。');
    }
  }, [cleanupMedia, stop]);

  const reset = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder?.state === 'recording') recorder.stop();
    recorderRef.current = null;
    cleanupMedia();
    setStatus('idle');
    setError(null);
    setElapsedMs(0);
    setBlob(null);
  }, [cleanupMedia]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const recorder = recorderRef.current;
      if (recorder?.state === 'recording') recorder.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (contextRef.current && contextRef.current.state !== 'closed') void contextRef.current.close();
    };
  }, []);

  return { status, error, elapsedMs, level, blob, start, stop, reset, maxMs: MAX_RECORDING_MS };
}

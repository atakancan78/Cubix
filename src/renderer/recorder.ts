import { tr } from './i18n.ts'
import { useCallback, useEffect, useRef, useState } from 'react'

/** Microphone recording; can stop by itself after a pause. */
export function useRecorder(onDone: (data: Uint8Array) => void, onError: (m: string) => void): { recording: boolean; level: number; start: (autoStop?: boolean) => Promise<void>; stop: (discard?: boolean) => void } {
  const [recording, setRecording] = useState(false), [level, setLevel] = useState(0)
  const cur = useRef<{ rec: MediaRecorder; discard: boolean } | null>(null), cb = useRef({ onDone, onError })
  cb.current = { onDone, onError }
  const stop = useCallback((discard = false) => { if (cur.current) { cur.current.discard = discard; if (cur.current.rec.state !== 'inactive') cur.current.rec.stop() } }, [])
  const start = useCallback(async (autoStop = false) => {
    if (cur.current) return
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) }
    catch { cb.current.onError(tr('No access to the microphone. Check that one is connected and that Windows allows access (Privacy → Microphone).')); return }
    const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' }), chunks: Blob[] = [], me = { rec, discard: false }
    cur.current = me
    const ac = new AudioContext(), an = ac.createAnalyser(), buf = new Float32Array(1024)
    an.fftSize = 1024
    ac.createMediaStreamSource(stream).connect(an)
    let spoke = false, quietSince = performance.now()
    const timer = setInterval(() => {
      an.getFloatTimeDomainData(buf)
      const rms = Math.sqrt(buf.reduce((n, x) => n + x * x, 0) / buf.length), now = performance.now()
      setLevel(Math.min(1, rms * 8))
      if (rms > 0.015) { spoke = true; quietSince = now } else if (autoStop && now - quietSince > (spoke ? 1400 : 12000)) { me.discard = !spoke; if (rec.state !== 'inactive') rec.stop() }
    }, 80)
    rec.ondataavailable = (e) => { chunks.push(e.data) }
    rec.onstop = () => {
      clearInterval(timer); void ac.close(); for (const t of stream.getTracks()) t.stop()
      cur.current = null; setRecording(false); setLevel(0)
      if (!me.discard) void new Blob(chunks).arrayBuffer().then((b) => cb.current.onDone(new Uint8Array(b)))
      else if (autoStop) cb.current.onDone(new Uint8Array())
    }
    rec.start(250); setRecording(true)
  }, [])
  useEffect(() => () => stop(true), [stop])
  return { recording, level, start, stop }
}
let playing: HTMLAudioElement | null = null
export const stopSpeaking = (): void => { playing?.pause(); playing?.dispatchEvent(new Event('ended')); playing = null }
export const playWav = (data: Uint8Array): Promise<void> => new Promise((res) => {
  stopSpeaking()
  const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'audio/wav' })), a = new Audio(url)
  playing = a
  a.onended = a.onerror = () => { URL.revokeObjectURL(url); res() }
  void a.play().catch(() => res())
})
export const plainText = (md: string): string => md.replace(/```[\s\S]*?```/g, ` ${tr('Code example.')} `).replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_#`>|]/g, '').replace(/^\s*[-+]\s+/gm, '').trim()

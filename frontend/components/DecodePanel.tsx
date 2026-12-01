"use client";

import { useRef, useState } from "react";
import { Decoded, post } from "@/lib/api";
import { arrayBufferToBase64, startRecording, toWavBase64 } from "@/lib/wav";
import type { Clip } from "./EncodePanel";
import { AudioOut, DecodedView, Spectrogram } from "./ui";

export default function DecodePanel({ clip }: { clip: Clip | null }) {
  const [source, setSource] = useState<Clip | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<Decoded | null>(null);
  const [recording, setRecording] = useState(false);
  const stopRef = useRef<null | (() => Promise<string>)>(null);
  const current = source ?? clip;

  async function onFile(f: File | undefined) {
    if (!f) return;
    setErr("");
    try {
      const audio = /\.wav$/i.test(f.name)
        ? arrayBufferToBase64(await f.arrayBuffer())
        : await toWavBase64(f);
      setSource({ audio, label: f.name });
      setRes(null);
    } catch {
      setErr("Couldn't read that audio file.");
    }
  }

  async function toggleRecord() {
    setErr("");
    if (!recording) {
      try {
        stopRef.current = await startRecording();
        setRecording(true);
      } catch {
        setErr("Microphone access was denied or is unavailable.");
      }
      return;
    }
    setRecording(false);
    const audio = await stopRef.current!();
    setSource({ audio, label: `mic recording ${new Date().toLocaleTimeString()}` });
    setRes(null);
  }

  async function decode() {
    if (!current) return;
    setBusy(true);
    setErr("");
    try {
      setRes(await post<Decoded>("/api/decode", { audio: current.audio, key }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="grid2">
        <div className="card">
          <label>Where is the message coming from?</label>
          <div className="actions">
            <label className="btn">
              Upload audio…
              <input hidden type="file" accept="audio/*,.wav" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
            <button className={`btn ${recording ? "rec" : ""}`} onClick={toggleRecord}>
              {recording ? "■ Stop & use recording" : "● Record from microphone"}
            </button>
            {clip && source && (
              <button className="btn ghost" onClick={() => setSource(null)}>
                Use last encoded
              </button>
            )}
          </div>
          <small className="muted">
            Over-the-air test: play the encoded WAV from a phone or speaker while recording here. Start recording first and
            stop after the sound ends.
          </small>
          {current ? (
            <div className="source">
              <span className="muted">Loaded:</span> {current.label}
              <AudioOut b64={current.audio} name="received.wav" />
            </div>
          ) : (
            <p className="muted">No audio yet — encode something, upload a WAV, or record.</p>
          )}
        </div>
        <div className="card">
          <label>
            Secret key
            <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="only needed for encrypted messages" />
          </label>
          <button className="btn primary" onClick={decode} disabled={!current || busy}>
            {busy ? "Listening…" : "Reveal hidden message"}
          </button>
        </div>
      </div>

      {err && <div className="alert bad">{err}</div>}
      {res && (
        <div className="card output">
          <DecodedView d={res} />
          {res.spectrogram && <Spectrogram png={res.spectrogram} title="Spectrogram of received audio" />}
        </div>
      )}
    </section>
  );
}

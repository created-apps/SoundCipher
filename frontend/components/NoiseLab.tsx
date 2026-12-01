"use client";

import { useState } from "react";
import { Decoded, post, SweepPoint } from "@/lib/api";
import type { Clip } from "./EncodePanel";
import { AudioOut, DecodedView, Spectrogram, SweepChart } from "./ui";

const NOISES: Record<string, string> = {
  white: "White noise — equal energy at every frequency (hiss)",
  pink: "Pink noise — more energy in the lows (rain, wind)",
  hum: "Mains hum — 50 Hz and harmonics (a bad cable)",
  jammer: "Jammer — a tone sweeping through our data band",
  crowd: "Crowd — bursts of speech-band noise (a busy café)",
};

type NoiseResult = { audio: string; spectrogram: string; decoded: Decoded };
type Run = { label: string; points: SweepPoint[] };

export default function NoiseLab({ clip }: { clip: Clip | null }) {
  const [kind, setKind] = useState("white");
  const [snr, setSnr] = useState(-16);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"" | "noise" | "sweep">("");
  const [err, setErr] = useState("");
  const [res, setRes] = useState<NoiseResult | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);

  async function apply() {
    if (!clip) return;
    setBusy("noise");
    setErr("");
    try {
      setRes(await post<NoiseResult>("/api/noise", { audio: clip.audio, snr, kind, key }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function sweep() {
    if (!clip) return;
    setBusy("sweep");
    setErr("");
    try {
      const r = await post<{ points: SweepPoint[]; fec: boolean; symbolMs: number }>("/api/sweep", {
        audio: clip.audio,
        kind,
        trials: 3,
      });
      const label = `${kind}, ${r.symbolMs} ms, FEC ${r.fec ? "on" : "off"}`;
      setRuns((old) => [{ label, points: r.points }, ...old].slice(0, 2));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  if (!clip) {
    return (
      <section className="panel">
        <div className="card">
          <p>Encode a text, symbol or image message first, then press <b>Send to Noise Lab</b>.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="panel">
      <div className="grid2">
        <div className="card">
          <div className="source">
            <span className="muted">Clean signal:</span> {clip.label}
          </div>
          <label>
            Kind of noise
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(NOISES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Signal-to-noise ratio: <b>{snr} dB</b>{" "}
            <span className="muted">
              ({snr >= 0 ? `signal ${Math.pow(10, snr / 10).toFixed(1)}× stronger` : `noise ${Math.pow(10, -snr / 10).toFixed(1)}× stronger`})
            </span>
            <input type="range" min={-30} max={20} value={snr} onChange={(e) => setSnr(+e.target.value)} />
          </label>
          <label>
            Secret key (if encrypted)
            <input value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <button className="btn primary" onClick={apply} disabled={!!busy}>
            {busy === "noise" ? "Adding noise…" : "Add noise & decode"}
          </button>
        </div>
        <div className="card">
          <label>Experiment: how much noise can the message survive?</label>
          <p className="muted">
            Runs the selected noise from −30 dB to +12 dB (3 trials per step) and measures how often the tones are misread,
            whether the sync chirp is still found, and whether the full message passes its CRC check. Run it, then re-encode
            with error correction or a different speed and run again to compare.
          </p>
          <button className="btn primary" onClick={sweep} disabled={!!busy}>
            {busy === "sweep" ? "Running experiment…" : "Run SNR sweep"}
          </button>
        </div>
      </div>

      {err && <div className="alert bad">{err}</div>}

      {runs.length > 0 && (
        <div className="card output">
          <SweepChart runs={runs} />
        </div>
      )}

      {res && (
        <div className="card output">
          <AudioOut b64={res.audio} name={`noisy-${kind}-${snr}dB.wav`} />
          <DecodedView d={res.decoded} />
          <Spectrogram png={res.spectrogram} title={`Spectrogram with ${kind} noise at ${snr} dB`} />
        </div>
      )}
    </section>
  );
}

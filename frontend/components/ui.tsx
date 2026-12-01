"use client";

import { useMemo } from "react";
import { b64ToBlob, Decoded, SweepPoint } from "@/lib/api";

export function AudioOut({ b64, name }: { b64: string; name: string }) {
  const url = useMemo(() => URL.createObjectURL(b64ToBlob(b64, "audio/wav")), [b64]);
  return (
    <div className="audio-row">
      <audio controls src={url} />
      <a className="btn ghost" href={url} download={name}>
        Download WAV
      </a>
    </div>
  );
}

export function Spectrogram({ png, title = "Spectrogram" }: { png: string; title?: string }) {
  return (
    <figure className="spectro">
      <figcaption>
        <span>{title}</span>
        <span className="muted">time → · frequency ↑ (0–10 kHz)</span>
      </figcaption>
      <img src={`data:image/png;base64,${png}`} alt={title} />
    </figure>
  );
}

/** Each received symbol drawn at the height of the tone the decoder picked.
 *  Bright = confident, red = the two strongest tones were close (likely error). */
export function SymbolMap({ nibbles, confidence }: { nibbles: number[]; confidence: number[] }) {
  const n = nibbles.length;
  const W = 900, H = 120;
  const w = W / Math.max(n, 1);
  return (
    <figure className="symmap">
      <figcaption>
        <span>Decoded tones ({n} symbols)</span>
        <span className="muted">height = tone 0–15 · red = low confidence</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {nibbles.map((v, i) => {
          const c = confidence[i] ?? 1;
          return (
            <rect
              key={i}
              x={i * w}
              y={H - (v + 1) * (H / 16)}
              width={Math.max(w - 0.5, 0.8)}
              height={H / 16 - 1}
              fill={c < 0.5 ? "var(--bad)" : "var(--accent)"}
              opacity={0.25 + 0.75 * c}
            />
          );
        })}
      </svg>
    </figure>
  );
}

export function DecodedView({ d }: { d: Decoded }) {
  if (!d.found || d.error) {
    return <div className="alert bad">{d.error ?? "Nothing found."}</div>;
  }
  return (
    <div className="decoded">
      <div className="badges">
        <span className={`badge ${d.crcOk ? "good" : "bad"}`}>{d.crcOk ? "CRC ✓ intact" : "CRC ✗ corrupted"}</span>
        <span className="badge">{d.type}</span>
        <span className="badge">{d.symbolMs} ms/symbol</span>
        {d.encrypted && <span className="badge">🔒 encrypted</span>}
        {d.fec && <span className="badge">FEC ×3 · {d.fecCorrections} fixed</span>}
        {d.meanConfidence !== undefined && (
          <span className="badge">confidence {(d.meanConfidence * 100).toFixed(1)}%</span>
        )}
        {d.symbolErrorRate !== undefined && (
          <span className={`badge ${d.symbolErrorRate > 0 ? "bad" : "good"}`}>
            {d.symbolErrors} tone errors ({(d.symbolErrorRate * 100).toFixed(1)}%)
          </span>
        )}
      </div>
      {d.warning && <div className="alert warn">{d.warning}</div>}
      {d.text !== undefined && <pre className="message">{d.text}</pre>}
      {d.symbols && <div className="message glyphs">{d.symbols}</div>}
      {d.image && (
        <img className="pixel" src={`data:image/png;base64,${d.image}`} alt="Decoded image" />
      )}
      {d.nibbles && d.confidence && <SymbolMap nibbles={d.nibbles} confidence={d.confidence} />}
    </div>
  );
}

const COLORS = { ser: "var(--bad)", success: "var(--good)", sync: "var(--info)" };

export function SweepChart({ runs }: { runs: { label: string; points: SweepPoint[] }[] }) {
  const W = 760, H = 300, L = 46, R = 16, T = 16, B = 40;
  const pts = runs[0]?.points ?? [];
  if (!pts.length) return null;
  const xs = pts.map((p) => p.snr);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const sx = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R);
  const sy = (v: number) => T + (1 - v) * (H - T - B);
  const path = (p: SweepPoint[], k: keyof typeof COLORS) =>
    p.map((q, i) => `${i ? "L" : "M"}${sx(q.snr)},${sy(q[k])}`).join("");
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} className="grid" />
            <text x={L - 8} y={sy(v) + 4} textAnchor="end" className="tick">
              {v * 100}%
            </text>
          </g>
        ))}
        {xs.filter((v) => v % 6 === 0).map((v) => (
          <text key={v} x={sx(v)} y={H - B + 18} textAnchor="middle" className="tick">
            {v}
          </text>
        ))}
        <text x={(W + L) / 2} y={H - 4} textAnchor="middle" className="tick">
          Signal-to-noise ratio (dB) — louder noise ←   → cleaner signal
        </text>
        {runs.map((r, ri) =>
          (Object.keys(COLORS) as (keyof typeof COLORS)[]).map((k) => (
            <path
              key={`${ri}-${k}`}
              d={path(r.points, k)}
              fill="none"
              stroke={COLORS[k]}
              strokeWidth={ri === 0 ? 2.5 : 1.5}
              strokeDasharray={ri === 0 ? undefined : "5 4"}
              opacity={ri === 0 ? 1 : 0.55}
            />
          )),
        )}
      </svg>
      <div className="legend">
        <span><i style={{ background: COLORS.success }} /> message recovered</span>
        <span><i style={{ background: COLORS.ser }} /> tone error rate</span>
        <span><i style={{ background: COLORS.sync }} /> sync chirp found</span>
        {runs.map((r, i) => (
          <span key={i} className="muted">
            {i === 0 ? "solid" : "dashed"}: {r.label}
          </span>
        ))}
      </div>
    </div>
  );
}

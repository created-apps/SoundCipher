"use client";

import { useState } from "react";
import { post } from "@/lib/api";
import { AudioOut, Spectrogram } from "./ui";

export type Clip = { audio: string; label: string };

const GLYPHS = ["★", "♥", "♦", "♣", "♠", "☀", "☾", "☁", "⚡", "✿", "♪", "☂", "✈", "⚓", "☯", "✉"];
const SPEEDS = [20, 30, 40, 60];
const STAT_LABELS: Record<string, string> = {
  symbols: "tones sent",
  payloadBytes: "payload bytes",
  symbolMs: "ms per tone",
  duration: "seconds",
  bitrate: "bits / second",
  encrypted: "encrypted",
  fec: "error correction",
  note: "note",
};
type Mode ="text" | "symbols" | "image" | "spectrogram";

type EncodeResult = {
  audio: string;
  spectrogram: string;
  info: Record<string, unknown> & { preview?: string; nibbles?: number[] };
};

export default function EncodePanel({ onClip }: { onClip: (c: Clip, go: "decode" | "noise") => void }) {
  const [mode, setMode] = useState<Mode>("text");
  const [text, setText] = useState("Meet me at the library at 4pm. Bring the blue notebook.");
  const [symbols, setSymbols] = useState("★☾⚓✉");
  const [image, setImage] = useState<File | null>(null);
  const [size, setSize] = useState(24);
  const [seconds, setSeconds] = useState(4);
  const [key, setKey] = useState("");
  const [fec, setFec] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<EncodeResult | null>(null);

  async function encode() {
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.set("mode", mode);
      fd.set("key", key);
      fd.set("fec", String(fec));
      fd.set("speed", String(speed));
      fd.set("text", text);
      fd.set("symbols", symbols);
      fd.set("size", String(size));
      fd.set("seconds", String(seconds));
      if (image) fd.set("image", image);
      setRes(await post<EncodeResult>("/api/encode", fd));
    } catch (e) {
      setErr((e as Error).message);
      setRes(null);
    } finally {
      setBusy(false);
    }
  }

  const label = mode === "text" ? `text: “${text.slice(0, 24)}…”` : mode;
  const info = res?.info ?? {};
  const shownInfo = Object.entries(info).filter(([k]) => !["preview", "nibbles"].includes(k));

  return (
    <section className="panel">
      <div className="seg">
        {(
          [
            ["text", "Text"],
            ["symbols", "Symbols"],
            ["image", "Image (data)"],
            ["spectrogram", "Image (spectrogram art)"],
          ] as [Mode, string][]
        ).map(([m, l]) => (
          <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
            {l}
          </button>
        ))}
      </div>

      <div className="grid2">
        <div className="card">
          {mode === "text" && (
            <label>
              Secret message
              <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
              <small className="muted">
                {new TextEncoder().encode(text).length} bytes · each byte becomes 2 tones
              </small>
            </label>
          )}

          {mode === "symbols" && (
            <>
              <label>Compose with symbols — each symbol is exactly one tone</label>
              <div className="glyph-pad">
                {GLYPHS.map((g, i) => (
                  <button key={g} onClick={() => setSymbols((s) => s + g)} title={`tone ${i}`}>
                    {g}
                    <small>{i}</small>
                  </button>
                ))}
              </div>
              <div className="glyph-line">
                <span className="message glyphs">{symbols || "…"}</span>
                <button className="btn ghost" onClick={() => setSymbols((s) => [...s].slice(0, -1).join(""))}>
                  ⌫
                </button>
                <button className="btn ghost" onClick={() => setSymbols("")}>
                  Clear
                </button>
              </div>
            </>
          )}

          {(mode === "image" || mode === "spectrogram") && (
            <>
              <label>
                Image
                <input type="file" accept="image/*" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
              </label>
              {mode === "image" ? (
                <label>
                  Resolution (4-bit greyscale)
                  <select value={size} onChange={(e) => setSize(+e.target.value)}>
                    {[16, 24, 32].map((s) => (
                      <option key={s} value={s}>
                        {s}×{s} — {s * s} tones
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  Length: {seconds}s
                  <input type="range" min={1} max={12} value={seconds} onChange={(e) => setSeconds(+e.target.value)} />
                  <small className="muted">
                    The picture is painted into the 1.5–9 kHz band. It sounds like hiss — only a spectrogram reveals it.
                  </small>
                </label>
              )}
            </>
          )}
        </div>

        <div className="card">
          {mode !== "spectrogram" ? (
            <>
              <label>
                Secret key (optional)
                <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="leave blank for no encryption" />
                <small className="muted">XOR with a SHA-256 keystream — a classroom cipher, not real security.</small>
              </label>
              <label>
                Symbol length: {SPEEDS[speed]} ms
                <input type="range" min={0} max={3} value={speed} onChange={(e) => setSpeed(+e.target.value)} />
                <small className="muted">Shorter = faster but more fragile. Rate ≈ {(4000 / SPEEDS[speed] / (fec ? 3 : 1)).toFixed(0)} bit/s</small>
              </label>
              <label className="check">
                <input type="checkbox" checked={fec} onChange={(e) => setFec(e.target.checked)} />
                Error correction (send every tone 3×, majority vote)
              </label>
            </>
          ) : (
            <p className="muted">
              Spectrogram art is an analog, visual channel: no key, no error correction. Students decode it with their eyes.
            </p>
          )}
          <button className="btn primary" onClick={encode} disabled={busy}>
            {busy ? "Encoding…" : "Encode to sound"}
          </button>
        </div>
      </div>

      {err && <div className="alert bad">{err}</div>}

      {res && (
        <div className="card output">
          <AudioOut b64={res.audio} name={`soundcipher-${mode}.wav`} />
          <div className="actions">
            <button className="btn" onClick={() => onClip({ audio: res.audio, label }, "decode")}>
              Send to Decoder →
            </button>
            <button className="btn" onClick={() => onClip({ audio: res.audio, label }, "noise")}>
              Send to Noise Lab →
            </button>
          </div>
          <div className="stats">
            {shownInfo.map(([k, v]) => (
              <div key={k}>
                <b>{v === true ? "yes" : v === false ? "no" : String(v)}</b>
                <span>{STAT_LABELS[k] ?? k}</span>
              </div>
            ))}
          </div>
          {info.preview && (
            <div className="preview">
              <img className="pixel" src={`data:image/png;base64,${info.preview}`} alt="What will be sent" />
              <small className="muted">What the receiver should reconstruct</small>
            </div>
          )}
          <Spectrogram png={res.spectrogram} />
        </div>
      )}
    </section>
  );
}

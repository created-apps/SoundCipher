"use client";

import { useState } from "react";
import DecodePanel from "@/components/DecodePanel";
import EncodePanel, { type Clip } from "@/components/EncodePanel";
import LearnPanel from "@/components/LearnPanel";
import NoiseLab from "@/components/NoiseLab";

type Tab = "encode" | "decode" | "noise" | "learn";
const TABS: [Tab, string, string][] = [
  ["encode", "Encode", "Hide a message in sound"],
  ["decode", "Decode", "Reveal what's hidden"],
  ["noise", "Noise Lab", "Break it on purpose"],
  ["learn", "How it works", "The science"],
];

export default function Home() {
  const [tab, setTab] = useState<Tab>("encode");
  const [clip, setClip] = useState<Clip | null>(null);

  return (
    <main>
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>
            {Array.from({ length: 9 }, (_, i) => (
              <i key={i} style={{ height: `${30 + 60 * Math.abs(Math.sin(i * 1.7))}%` }} />
            ))}
          </span>
          <div>
            <h1>SoundCipher</h1>
            <p>Hide text, symbols and images inside sound waves.</p>
          </div>
        </div>
        <nav>
          {TABS.map(([id, label, sub]) => (
            <button key={id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
              {label}
              <small>{sub}</small>
            </button>
          ))}
        </nav>
      </header>

      {/* Panels stay mounted so their state survives switching tabs. */}
      <div hidden={tab !== "encode"}>
        <EncodePanel
          onClip={(c, go) => {
            setClip(c);
            setTab(go);
          }}
        />
      </div>
      <div hidden={tab !== "decode"}>
        <DecodePanel clip={clip} />
      </div>
      <div hidden={tab !== "noise"}>
        <NoiseLab clip={clip} />
      </div>
      <div hidden={tab !== "learn"}>
        <LearnPanel />
      </div>
    </main>
  );
}

export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5050";

export type Decoded = {
  found: boolean;
  error?: string;
  warning?: string;
  type?: "text" | "symbols" | "image";
  text?: string;
  symbols?: string;
  image?: string;
  imageSize?: [number, number];
  crcOk?: boolean;
  fec?: boolean;
  encrypted?: boolean;
  symbolMs?: number;
  payloadBytes?: number;
  confidence?: number[];
  meanConfidence?: number;
  fecCorrections?: number;
  nibbles?: number[];
  syncQuality?: number;
  symbolErrorRate?: number;
  symbolErrors?: number;
  spectrogram?: string;
  duration?: number;
};

export type SweepPoint = { snr: number; ser: number; success: number; sync: number };

export async function post<T>(path: string, body: FormData | object): Promise<T> {
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: "POST",
      body: isForm ? body : JSON.stringify(body),
      headers: isForm ? undefined : { "Content-Type": "application/json" },
    });
  } catch {
    throw new Error(`Can't reach the Flask backend at ${API}. Is "python app.py" running?`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export function b64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}

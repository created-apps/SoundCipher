
from __future__ import annotations

import base64
import hashlib
import io
import struct
import wave

import numpy as np
from flask import Flask, jsonify, request
from PIL import Image

# ──────────────────────────────────────────────────────────────────────────────
# Modem constants
# ──────────────────────────────────────────────────────────────────────────────
SR = 44100                       # sample rate (Hz)
BASE_FREQ = 1200.0               # frequency of tone 0
TONE_STEP = 200.0                # spacing between the 16 tones
TONES = BASE_FREQ + TONE_STEP * np.arange(16)          # 1200 … 4200 Hz
SPEEDS_MS = [20, 30, 40, 60]     # selectable symbol durations (index sent in-band)
SPEED_SYMBOL_MS = 80             # the speed marker itself always uses this length
CHIRP_S = 0.25                   # sync chirp length
CHIRP_F0, CHIRP_F1 = 600.0, 5000.0
GAP_S = 0.05                     # silence between chirp and data
RAMP_S = 0.002                   # raised-cosine edge on every tone (no clicks)
AMPLITUDE = 0.6

TYPE_TEXT, TYPE_SYMBOLS, TYPE_IMAGE = 1, 2, 3
FLAG_ENCRYPTED = 0x80
FLAG_FEC = 0x40
TYPE_NAMES = {TYPE_TEXT: "text", TYPE_SYMBOLS: "symbols", TYPE_IMAGE: "image"}

# 16 glyphs → one tone each. A symbol message is literally a melody.
GLYPHS = ["★", "♥", "♦", "♣", "♠", "☀", "☾", "☁", "⚡", "✿", "♪", "☂", "✈", "⚓", "☯", "✉"]

HEADER_REPEAT = 3                # header is always sent 3× so we can trust the flags


# ──────────────────────────────────────────────────────────────────────────────
# Small helpers: CRC, cipher, nibbles, WAV I/O
# ──────────────────────────────────────────────────────────────────────────────
def crc16_ccitt(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else (crc << 1)
            crc &= 0xFFFF
    return crc


def keystream(key: str, n: int) -> bytes:
    """SHA-256 in counter mode. A teaching cipher — NOT real-world security."""
    out = bytearray()
    counter = 0
    while len(out) < n:
        out += hashlib.sha256(f"{key}:{counter}".encode()).digest()
        counter += 1
    return bytes(out[:n])


def xor_bytes(data: bytes, key: str) -> bytes:
    ks = keystream(key, len(data))
    return bytes(a ^ b for a, b in zip(data, ks))


def bytes_to_nibbles(data: bytes) -> list[int]:
    out = []
    for b in data:
        out += [b >> 4, b & 0x0F]
    return out


def nibbles_to_bytes(nibs: list[int]) -> bytes:
    if len(nibs) % 2:
        nibs = nibs + [0]
    return bytes((nibs[i] << 4) | nibs[i + 1] for i in range(0, len(nibs), 2))


def to_wav_bytes(signal: np.ndarray, sr: int = SR) -> bytes:
    pcm = np.clip(signal, -1, 1)
    pcm = (pcm * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    return buf.getvalue()


def from_wav_bytes(raw: bytes) -> np.ndarray:
    """Read a PCM WAV (8/16/24/32-bit, any channels, any rate) → mono float @ SR."""
    with wave.open(io.BytesIO(raw), "rb") as w:
        ch, width, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        frames = w.readframes(n)
    if width == 1:
        x = (np.frombuffer(frames, np.uint8).astype(np.float64) - 128) / 128
    elif width == 2:
        x = np.frombuffer(frames, "<i2").astype(np.float64) / 32768
    elif width == 3:
        b = np.frombuffer(frames, np.uint8).reshape(-1, 3)
        v = (b[:, 0].astype(np.int32) | (b[:, 1].astype(np.int32) << 8) | (b[:, 2].astype(np.int32) << 16))
        v = np.where(v & 0x800000, v - 0x1000000, v)
        x = v.astype(np.float64) / 8388608
    elif width == 4:
        x = np.frombuffer(frames, "<i4").astype(np.float64) / 2147483648
    else:
        raise ValueError(f"Unsupported sample width: {width} bytes")
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    if sr != SR and len(x) > 1:  # simple linear resample — good enough for tones
        t_old = np.arange(len(x)) / sr
        t_new = np.arange(int(len(x) * SR / sr)) / SR
        x = np.interp(t_new, t_old, x)
    return x


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


# ──────────────────────────────────────────────────────────────────────────────
# Audio building blocks
# ──────────────────────────────────────────────────────────────────────────────
def chirp() -> np.ndarray:
    t = np.arange(int(CHIRP_S * SR)) / SR
    k = (CHIRP_F1 - CHIRP_F0) / CHIRP_S
    sig = np.sin(2 * np.pi * (CHIRP_F0 * t + 0.5 * k * t ** 2))
    return sig * np.hanning(len(sig))


def tone(freq: float, dur_s: float) -> np.ndarray:
    n = int(round(dur_s * SR))
    t = np.arange(n) / SR
    sig = np.sin(2 * np.pi * freq * t)
    r = int(RAMP_S * SR)
    env = np.ones(n)
    ramp = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, r))
    env[:r], env[-r:] = ramp, ramp[::-1]
    return sig * env


def build_frame(mtype: int, payload: bytes, key: str, fec: bool, speed_idx: int):
    """Return (audio, info) for a complete transmission."""
    flags = mtype
    if key:
        payload = xor_bytes(payload, key)
        flags |= FLAG_ENCRYPTED
    if fec:
        flags |= FLAG_FEC
    if len(payload) > 0xFFFF:
        raise ValueError("Message too long (max 65535 bytes)")

    header = struct.pack(">BH", flags, len(payload))
    crc = crc16_ccitt(header + payload)
    body = payload + struct.pack(">H", crc)

    header_nibs = [n for n in bytes_to_nibbles(header) for _ in range(HEADER_REPEAT)]
    body_nibs = bytes_to_nibbles(body)
    sent_body = [n for n in body_nibs for _ in range(3)] if fec else body_nibs
    symbols = header_nibs + sent_body

    sym_s = SPEEDS_MS[speed_idx] / 1000
    parts = [chirp(), np.zeros(int(GAP_S * SR)), tone(TONES[speed_idx], SPEED_SYMBOL_MS / 1000)]
    parts += [tone(TONES[s], sym_s) for s in symbols]
    parts.append(np.zeros(int(0.1 * SR)))
    audio = np.concatenate([np.zeros(int(0.1 * SR))] + parts) * AMPLITUDE

    info = {
        "symbols": len(symbols),
        "payloadBytes": len(payload),
        "symbolMs": SPEEDS_MS[speed_idx],
        "duration": round(len(audio) / SR, 2),
        "bitrate": round(4 / sym_s / (3 if fec else 1), 1),
        "encrypted": bool(key),
        "fec": fec,
        "nibbles": symbols,
    }
    return audio, info


# ──────────────────────────────────────────────────────────────────────────────
# Spectrogram (computed + coloured by hand so students can see how)
# ──────────────────────────────────────────────────────────────────────────────
_CMAP_STOPS = np.array([  # "magma"-like: black → purple → orange → pale yellow
    [0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99],
    [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 253, 191]], dtype=np.float64)


def colormap(v: np.ndarray) -> np.ndarray:
    v = np.clip(v, 0, 1) * (len(_CMAP_STOPS) - 1)
    i = np.floor(v).astype(int).clip(0, len(_CMAP_STOPS) - 2)
    f = (v - i)[..., None]
    return (_CMAP_STOPS[i] * (1 - f) + _CMAP_STOPS[i + 1] * f).astype(np.uint8)


def spectrogram_png(x: np.ndarray, fmax: float = 10000, width: int = 900, height: int = 300) -> str:
    n_fft, hop = 1024, 256
    if len(x) < n_fft:
        x = np.pad(x, (0, n_fft - len(x)))
    frames = np.lib.stride_tricks.sliding_window_view(x, n_fft)[::hop] * np.hanning(n_fft)
    mag = np.abs(np.fft.rfft(frames, axis=1))
    kmax = int(fmax / (SR / n_fft))
    db = 20 * np.log10(mag[:, :kmax] + 1e-9)
    top = db.max()
    norm = (db - (top - 80)) / 80                       # 80 dB dynamic range
    img = colormap(norm.T[::-1])                        # low frequencies at the bottom
    pil = Image.fromarray(img).resize((width, height), Image.BILINEAR)
    buf = io.BytesIO()
    pil.save(buf, "PNG")
    return b64(buf.getvalue())


# ──────────────────────────────────────────────────────────────────────────────
# Spectrogram art: paint an image into the time-frequency plane
# ──────────────────────────────────────────────────────────────────────────────
def image_to_spectrogram_audio(img: Image.Image, seconds: float = 4.0,
                               f_lo: float = 1500, f_hi: float = 9000) -> np.ndarray:
    n_fft, hop = 2048, 512
    n_cols = max(8, int(seconds * SR / hop))
    bin_hz = SR / n_fft
    k_lo, k_hi = int(f_lo / bin_hz), int(f_hi / bin_hz)
    rows = k_hi - k_lo

    g = np.asarray(img.convert("L").resize((n_cols, rows), Image.LANCZOS), dtype=np.float64) / 255
    g = g[::-1] ** 1.5                                   # flip: top of image = high pitch
    rng = np.random.default_rng(7)
    win = np.hanning(n_fft)
    out = np.zeros(n_cols * hop + n_fft)
    for c in range(n_cols):
        spec = np.zeros(n_fft // 2 + 1, dtype=complex)
        spec[k_lo:k_hi] = g[:, c] * np.exp(2j * np.pi * rng.random(rows))
        out[c * hop:c * hop + n_fft] += np.fft.irfft(spec, n_fft) * win
    out /= np.max(np.abs(out)) + 1e-12
    pad = np.zeros(int(0.2 * SR))
    return np.concatenate([pad, out * 0.8, pad])


# ──────────────────────────────────────────────────────────────────────────────
# Decoder
# ──────────────────────────────────────────────────────────────────────────────
def find_sync(x: np.ndarray):
    """Matched filter: correlate with the known chirp, return (start_index, quality)."""
    ref = chirp()
    n = len(x) + len(ref)
    nfft = 1 << (n - 1).bit_length()
    corr = np.fft.irfft(np.fft.rfft(x, nfft) * np.conj(np.fft.rfft(ref, nfft)), nfft)[:len(x)]
    corr = np.abs(corr)
    peak = int(np.argmax(corr))
    # Quality = peak height relative to the typical correlation level.
    quality = float(corr[peak] / (np.median(corr) * 10 + 1e-12))
    return peak, quality


def tone_energies(seg: np.ndarray) -> np.ndarray:
    """Energy of each of the 16 tones in one symbol (DFT evaluated at those freqs)."""
    n = len(seg)
    lo, hi = int(n * 0.1), int(n * 0.9)                 # skip edges (ramps, echoes)
    s = seg[lo:hi]
    t = np.arange(len(s)) / SR
    basis = np.exp(-2j * np.pi * TONES[:, None] * t[None, :])
    return np.abs(basis @ s) ** 2


def demod(x: np.ndarray, start: int, sym_s: float, count: int):
    n = int(round(sym_s * SR))
    nibs, confs = [], []
    for i in range(count):
        a = start + i * n
        seg = x[a:a + n]
        if len(seg) < n:
            seg = np.pad(seg, (0, n - len(seg)))
        e = tone_energies(seg)
        order = np.argsort(e)[::-1]
        nibs.append(int(order[0]))
        confs.append(float(1 - e[order[1]] / (e[order[0]] + 1e-12)))  # 1 = clean, 0 = ambiguous
    return nibs, confs


def majority(nibs: list[int], k: int) -> list[int]:
    out = []
    for i in range(0, len(nibs) - k + 1, k):
        grp = nibs[i:i + k]
        out.append(max(set(grp), key=grp.count))
    return out


def decode_audio(x: np.ndarray, key: str = "", sync_at: int | None = None) -> dict:
    """Decode a frame. `sync_at` skips the chirp search (used by the experiment
    to separate "lost sync" from "symbol errors")."""
    result: dict = {"found": False}
    if sync_at is None:
        peak, quality = find_sync(x)
    else:
        peak, quality = sync_at, 99.0
    result["syncQuality"] = round(quality, 2)
    result["syncPeak"] = int(peak)
    if quality < 1.0:
        result["error"] = "No SoundCipher data frame detected. Look at the spectrogram — the message may be visual."
        return result

    pos = peak + int(CHIRP_S * SR) + int(GAP_S * SR)
    speed_nibs, _ = demod(x, pos, SPEED_SYMBOL_MS / 1000, 1)
    speed_idx = speed_nibs[0]
    if speed_idx >= len(SPEEDS_MS):
        result["error"] = "Sync found but the speed marker is unreadable (too much noise?)."
        return result
    sym_s = SPEEDS_MS[speed_idx] / 1000
    pos += int(round(SPEED_SYMBOL_MS / 1000 * SR))
    n = int(round(sym_s * SR))

    hdr_raw, hdr_conf = demod(x, pos, sym_s, 6 * HEADER_REPEAT)
    header = nibbles_to_bytes(majority(hdr_raw, HEADER_REPEAT))
    flags, length = struct.unpack(">BH", header)
    mtype = flags & 0x0F
    fec = bool(flags & FLAG_FEC)
    encrypted = bool(flags & FLAG_ENCRYPTED)
    pos += 6 * HEADER_REPEAT * n

    body_syms = (length + 2) * 2 * (3 if fec else 1)
    available = (len(x) - pos) // n
    if mtype not in TYPE_NAMES or body_syms > available:
        result.update(found=True, error="Header corrupted — the length/type fields don't make sense.",
                      symbolMs=SPEEDS_MS[speed_idx])
        return result

    raw, conf = demod(x, pos, sym_s, body_syms)
    body_nibs = majority(raw, 3) if fec else raw
    corrected = sum(1 for i in range(0, len(raw), 3) if fec and len(set(raw[i:i + 3])) > 1)
    body = nibbles_to_bytes(body_nibs)
    payload, crc_rx = body[:-2], struct.unpack(">H", body[-2:])[0]
    crc_ok = crc16_ccitt(header + payload) == crc_rx

    result.update(
        found=True, type=TYPE_NAMES[mtype], fec=fec, encrypted=encrypted, crcOk=crc_ok,
        symbolMs=SPEEDS_MS[speed_idx], payloadBytes=length,
        confidence=[round(c, 3) for c in hdr_conf + conf],
        meanConfidence=round(float(np.mean(hdr_conf + conf)), 3),
        fecCorrections=corrected,
        nibbles=hdr_raw + raw,
    )
    if encrypted:
        if not key:
            result["warning"] = "This message is encrypted. Enter the secret key to reveal it."
            result["text"] = payload.decode("latin-1")
            return result
        payload = xor_bytes(payload, key)

    try:
        if mtype == TYPE_TEXT:
            result["text"] = payload.decode("utf-8", errors="replace")
        elif mtype == TYPE_SYMBOLS:
            count = struct.unpack(">H", payload[:2])[0]
            idx = bytes_to_nibbles(payload[2:])[:count]
            result["symbols"] = "".join(GLYPHS[i] for i in idx)
        elif mtype == TYPE_IMAGE:
            w, h = payload[0], payload[1]
            px = np.array(bytes_to_nibbles(payload[2:])[:w * h], dtype=np.uint8)
            px = np.pad(px, (0, w * h - len(px))) * 17
            img = Image.fromarray(px.reshape(h, w)).resize((w * 8, h * 8), Image.NEAREST)
            buf = io.BytesIO()
            img.save(buf, "PNG")
            result["image"] = b64(buf.getvalue())
            result["imageSize"] = [w, h]
    except Exception as exc:  # garbage after a wrong key / heavy noise
        result["warning"] = f"Could not interpret payload ({exc}). Wrong key or too much noise?"
    return result


# ──────────────────────────────────────────────────────────────────────────────
# Noise
# ──────────────────────────────────────────────────────────────────────────────
def make_noise(kind: str, n: int, rng: np.random.Generator) -> np.ndarray:
    if kind == "white":
        return rng.standard_normal(n)
    if kind == "pink":        # 1/f spectrum: shape white noise in the frequency domain
        spec = np.fft.rfft(rng.standard_normal(n))
        f = np.fft.rfftfreq(n, 1 / SR)
        f[0] = f[1]
        return np.fft.irfft(spec / np.sqrt(f), n)
    if kind == "hum":         # mains hum + harmonics + a little hiss
        t = np.arange(n) / SR
        h = sum(np.sin(2 * np.pi * 50 * k * t + rng.random() * 6) / k for k in range(1, 12))
        return h + 0.05 * rng.standard_normal(n)
    if kind == "jammer":      # a tone sweeping right through the data band
        t = np.arange(n) / SR
        f = 2700 + 1600 * np.sin(2 * np.pi * 0.35 * t)
        return np.sin(2 * np.pi * np.cumsum(f) / SR) + 0.1 * rng.standard_normal(n)
    if kind == "crowd":       # bursts of band-limited noise, like chatter
        base = rng.standard_normal(n)
        spec = np.fft.rfft(base)
        f = np.fft.rfftfreq(n, 1 / SR)
        spec[(f < 300) | (f > 3500)] = 0
        voice = np.fft.irfft(spec, n)
        env = np.repeat(rng.random(n // 2205 + 1) ** 2, 2205)[:n]
        return voice * np.convolve(env, np.ones(800) / 800, "same")
    raise ValueError(f"Unknown noise type: {kind}")


def add_noise(x: np.ndarray, snr_db: float, kind: str, seed: int | None = None) -> np.ndarray:
    rng = np.random.default_rng(seed)
    active = x[np.abs(x) > 1e-4]
    p_sig = np.mean(active ** 2) if len(active) else 1e-6
    noise = make_noise(kind, len(x), rng)
    noise *= np.sqrt(p_sig / (np.mean(noise ** 2) * 10 ** (snr_db / 10)))
    y = x + noise
    peak = np.max(np.abs(y))
    return y / peak * 0.95 if peak > 1 else y


# ──────────────────────────────────────────────────────────────────────────────
# Flask app
# ──────────────────────────────────────────────────────────────────────────────
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024


@app.after_request
def cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return resp


@app.errorhandler(ValueError)
def bad_request(err):
    return jsonify(error=str(err)), 400


def audio_from_request() -> np.ndarray:
    if "audio" in request.files:
        return from_wav_bytes(request.files["audio"].read())
    data = request.get_json(silent=True) or {}
    if data.get("audio"):
        return from_wav_bytes(base64.b64decode(data["audio"]))
    raise ValueError("No audio supplied (upload a WAV file).")


def field(name: str, default=None):
    if request.is_json:
        return (request.get_json(silent=True) or {}).get(name, default)
    return request.form.get(name, default)


def audio_response(audio: np.ndarray, **extra):
    return jsonify(audio=b64(to_wav_bytes(audio)), spectrogram=spectrogram_png(audio), **extra)


@app.get("/api/config")
def config():
    return jsonify(
        tones=TONES.tolist(), glyphs=GLYPHS, speeds=SPEEDS_MS, sampleRate=SR,
        noiseTypes=["white", "pink", "hum", "jammer", "crowd"],
    )


@app.route("/api/encode", methods=["POST", "OPTIONS"])
def encode():
    if request.method == "OPTIONS":
        return "", 204
    mode = field("mode", "text")
    key = (field("key", "") or "").strip()
    fec = str(field("fec", "false")).lower() in ("1", "true", "on")
    speed = int(field("speed", 2))
    if not 0 <= speed < len(SPEEDS_MS):
        raise ValueError("Invalid speed")

    if mode == "text":
        text = field("text", "") or ""
        if not text:
            raise ValueError("Type a message first.")
        audio, info = build_frame(TYPE_TEXT, text.encode("utf-8"), key, fec, speed)

    elif mode == "symbols":
        seq = field("symbols", "") or ""
        idx = [GLYPHS.index(ch) for ch in seq if ch in GLYPHS]
        if not idx:
            raise ValueError("Pick at least one symbol.")
        payload = struct.pack(">H", len(idx)) + nibbles_to_bytes(idx)
        audio, info = build_frame(TYPE_SYMBOLS, payload, key, fec, speed)

    elif mode in ("image", "spectrogram"):
        f = request.files.get("image")
        if not f:
            raise ValueError("Upload an image first.")
        img = Image.open(f.stream)
        if mode == "spectrogram":
            seconds = float(field("seconds", 4))
            audio = image_to_spectrogram_audio(img, seconds=min(max(seconds, 1), 15))
            info = {"duration": round(len(audio) / SR, 2), "note": "Visual channel — open the spectrogram to see it."}
        else:
            size = int(field("size", 24))
            if size not in (16, 24, 32):
                raise ValueError("Image size must be 16, 24 or 32")
            gray = img.convert("L").resize((size, size), Image.LANCZOS)
            px = (np.asarray(gray, dtype=np.uint16) * 15 + 127) // 255     # 4-bit greyscale
            payload = bytes([size, size]) + nibbles_to_bytes(px.flatten().tolist())
            audio, info = build_frame(TYPE_IMAGE, payload, key, fec, speed)
            prev = Image.fromarray((px * 17).astype(np.uint8)).resize((size * 8, size * 8), Image.NEAREST)
            buf = io.BytesIO()
            prev.save(buf, "PNG")
            info["preview"] = b64(buf.getvalue())
    else:
        raise ValueError(f"Unknown mode: {mode}")

    return audio_response(audio, info=info)


@app.route("/api/decode", methods=["POST", "OPTIONS"])
def decode():
    if request.method == "OPTIONS":
        return "", 204
    x = audio_from_request()
    key = (field("key", "") or "").strip()
    res = decode_audio(x, key)
    res["spectrogram"] = spectrogram_png(x)
    res["duration"] = round(len(x) / SR, 2)
    return jsonify(res)


@app.route("/api/noise", methods=["POST", "OPTIONS"])
def noise():
    """Add noise at a chosen SNR, then immediately try to decode."""
    if request.method == "OPTIONS":
        return "", 204
    x = audio_from_request()
    snr = float(field("snr", 10))
    kind = field("kind", "white")
    key = (field("key", "") or "").strip()
    y = add_noise(x, snr, kind)
    clean = decode_audio(x, key)
    noisy = decode_audio(y, key)
    if clean.get("nibbles") and noisy.get("nibbles"):
        a, b = clean["nibbles"], noisy["nibbles"]
        m = min(len(a), len(b))
        errors = sum(1 for i in range(m) if a[i] != b[i]) + abs(len(a) - len(b))
        noisy["symbolErrorRate"] = round(errors / max(len(a), 1), 4)
        noisy["symbolErrors"] = errors
    return audio_response(y, decoded=noisy)


@app.route("/api/sweep", methods=["POST", "OPTIONS"])
def sweep():
    """Experiment: symbol-error-rate and message-recovery rate vs SNR."""
    if request.method == "OPTIONS":
        return "", 204
    x = audio_from_request()
    kind = field("kind", "white")
    trials = max(1, min(int(field("trials", 3)), 10))
    ref = decode_audio(x)
    if not ref.get("nibbles"):
        raise ValueError("The clean audio doesn't decode — sweep needs a SoundCipher data frame.")
    truth, peak = ref["nibbles"], ref["syncPeak"]
    points = []
    for snr in range(-30, 13, 2):
        ser, ok, synced = [], 0, 0
        for t in range(trials):
            y = add_noise(x, snr, kind, seed=(snr + 100) * 100 + t)
            # 1) Can the receiver still find the frame on its own?
            p, q = find_sync(y)
            synced += 1 if q >= 1.0 and abs(p - peak) < 20 else 0
            # 2) Given perfect timing, how many tones are misread? Was the message recovered?
            d = decode_audio(y, sync_at=peak)
            got = d.get("nibbles") or []
            m = min(len(truth), len(got))
            err = sum(1 for i in range(m) if truth[i] != got[i]) + (len(truth) - m)
            ser.append(err / len(truth))
            ok += 1 if d.get("crcOk") else 0
        points.append({"snr": snr, "ser": round(float(np.mean(ser)), 4),
                       "success": round(ok / trials, 3), "sync": round(synced / trials, 3)})
    return jsonify(points=points, kind=kind, fec=ref.get("fec"), symbolMs=ref.get("symbolMs"))


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5050, debug=True)

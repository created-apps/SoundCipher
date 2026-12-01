# SoundCipher

A secret messaging system that hides **text, symbols and images inside sound**. Students encode messages as audio, look at them in a spectrogram, add noise on purpose, and measure how much interference a message can survive.

- **Backend:** Flask + NumPy, all in one file: [`backend/app.py`](backend/app.py)
- **Frontend:** Next.js (App Router, TypeScript), in [`frontend/`](frontend)

## Run it

You need Python 3.10+ and Node 18+.

```bash
cd backend && pip install -r requirements.txt && python app.py
```

In a second terminal:

```bash
cd frontend && npm install && npm run dev
```

Open http://localhost:3000. The frontend calls the backend at `http://localhost:5050`. To point it somewhere else, set `NEXT_PUBLIC_API_URL`. (Port 5050 is used because macOS AirPlay takes 5000.)

## What it does

| Tab | Purpose |
|---|---|
| **Encode** | Turn text, a sequence of 16 symbols, or an image into a WAV file. Options: secret key, symbol speed, error correction. |
| **Decode** | Upload a WAV/MP3, use the last encoded clip, or **record from the microphone** to receive a message played across the room. |
| **Noise Lab** | Add white, pink, mains hum, jammer or crowd noise at any SNR, then decode. Run an SNR sweep to plot error rate and recovery against noise level. |
| **How it works** | The tone alphabet, key concepts and investigation prompts for students. |

## How the signal works

```
message → bytes → XOR cipher (optional) → header + CRC-16 → 4-bit nibbles
        → ×3 repetition (optional FEC) → 16-tone MFSK (1200–4200 Hz) → WAV
```

- **Sync:** every message starts with a 600→5000 Hz chirp. The decoder finds it with a matched filter (FFT cross-correlation).
- **Speed marker:** one 80 ms tone tells the receiver the symbol length (20/30/40/60 ms).
- **Header:** type, flags (encrypted, FEC) and length, always sent 3× so it can be trusted.
- **Demodulation:** for each symbol slot it measures the energy at the 16 tone frequencies and picks the loudest. The ratio of the top two is reported as confidence.
- **Image (data):** shrunk to 16/24/32 px, 4-bit greyscale, sent as nibbles and rebuilt exactly.
- **Image (spectrogram art):** the image is painted directly into the 1.5–9 kHz band with an inverse FFT. It sounds like hiss and only shows up in a spectrogram. That is steganography rather than a digital channel.

The cipher is a SHA-256 keystream XOR. It's meant for teaching, not real security.

## API

| Endpoint | Body | Returns |
|---|---|---|
| `GET /api/config` | – | tones, glyphs, speeds, noise types |
| `POST /api/encode` | form/JSON: `mode` (`text`/`symbols`/`image`/`spectrogram`), `text`, `symbols`, `image` file, `size`, `seconds`, `key`, `fec`, `speed` (0–3) | `audio` (base64 WAV), `spectrogram` (base64 PNG), `info` |
| `POST /api/decode` | `audio` (base64 WAV or file upload), `key` | decoded message, CRC status, per-symbol tones and confidence, spectrogram |
| `POST /api/noise` | `audio`, `snr`, `kind`, `key` | noisy audio, spectrogram, decode result with tone-error rate |
| `POST /api/sweep` | `audio`, `kind`, `trials` | per-SNR tone-error rate, sync rate and message-recovery rate |

## Things students will discover

- Narrowband tones survive broadband noise that is many times louder: white noise needs to reach about −18 dB SNR before messages fail.
- Mains hum does almost nothing, even at −30 dB, because it sits below the data band.
- A jammer sweeping through the band is the real threat. Error correction moves the failure point by several dB, at 3× the airtime.
- With a wrong key the CRC still passes. Integrity and secrecy are different things.

const GLYPHS = ["★", "♥", "♦", "♣", "♠", "☀", "☾", "☁", "⚡", "✿", "♪", "☂", "✈", "⚓", "☯", "✉"];

const STEPS = [
  ["Bytes", "Text is turned into UTF-8 bytes. Images are shrunk and each pixel stored as a 4-bit grey level. Symbols are already 4-bit numbers."],
  ["Cipher", "With a key, every byte is XOR-ed with a keystream made from SHA-256(key). Without the key the bytes look random."],
  ["Header + CRC", "We prepend type, flags and length (sent 3× so it survives noise) and append a CRC-16 checksum so the receiver knows if anything broke."],
  ["Nibbles → tones", "Each byte is split into two 4-bit nibbles (0–15). Each nibble picks one of 16 tones: 1200, 1400 … 4200 Hz. This is MFSK modulation."],
  ["Sync chirp", "A rising 600→5000 Hz sweep starts every message. The decoder slides a copy of it across the recording (a matched filter) to find exactly where the data begins."],
  ["Decode", "For every symbol slot the decoder measures the energy at all 16 frequencies (a Fourier transform at just those points) and picks the loudest."],
];

const CHALLENGES = [
  "Find the lowest SNR at which a 20-character message still passes its CRC with white noise. Repeat with error correction on. How many dB did FEC buy you, and what did it cost in transmission time?",
  "Mains hum barely affects the decoder, even when it is louder than the signal. Use the spectrogram to explain why.",
  "Compare the jammer at 20 ms and 60 ms symbols. Which survives better, and why does a longer symbol help?",
  "Encode an image with spectrogram art and a text message separately. Which one can a human read through noise? Which one can a computer read?",
  "Play a message from your phone across the room and record it with the Decoder. What breaks first: sync, header, or payload?",
  "Decode an encrypted message without the key. Is the CRC still OK? What does that tell you about the difference between integrity and secrecy?",
];

export default function LearnPanel() {
  return (
    <section className="panel learn">
      <div className="card">
        <h2>How a message becomes sound</h2>
        <ol className="steps">
          {STEPS.map(([t, d], i) => (
            <li key={t}>
              <b>
                {i + 1}. {t}
              </b>
              <p>{d}</p>
            </li>
          ))}
        </ol>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>The tone alphabet</h2>
          <table className="tones">
            <thead>
              <tr>
                <th>Nibble</th>
                <th>Binary</th>
                <th>Frequency</th>
                <th>Symbol</th>
              </tr>
            </thead>
            <tbody>
              {GLYPHS.map((g, i) => (
                <tr key={i}>
                  <td>{i}</td>
                  <td>{i.toString(2).padStart(4, "0")}</td>
                  <td>{1200 + 200 * i} Hz</td>
                  <td className="glyphs">{g}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">
            Example: the letter <b>A</b> is byte 65 = 0100 0001 → nibbles 4 and 1 → tones 2000 Hz then 1400 Hz.
          </p>
        </div>

        <div className="card">
          <h2>Key ideas</h2>
          <dl className="ideas">
            <dt>Spectrogram</dt>
            <dd>A picture of sound: time left→right, pitch bottom→top, brightness = loudness. Each tone in our signal is a short bright dash.</dd>
            <dt>Signal-to-noise ratio (SNR)</dt>
            <dd>Power of the signal ÷ power of the noise, in decibels. 0 dB means equal; −10 dB means the noise is 10× stronger.</dd>
            <dt>Why tones survive noise</dt>
            <dd>Each tone puts all its energy in one narrow frequency. Broadband noise spreads its energy everywhere, so very little lands on top of our tone.</dd>
            <dt>Forward error correction</dt>
            <dd>Sending each tone 3 times lets the receiver out-vote a single mistake — at the cost of 3× the airtime.</dd>
            <dt>Steganography vs cryptography</dt>
            <dd>Spectrogram art hides that a message exists. The key hides what it says. Real spies use both.</dd>
          </dl>
        </div>
      </div>

      <div className="card">
        <h2>Investigations</h2>
        <ol className="challenges">
          {CHALLENGES.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}

import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SoundCipher — secret messages in sound",
  description: "Encode text, symbols and images as audio, visualise spectrograms, and test how noise affects recovery.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

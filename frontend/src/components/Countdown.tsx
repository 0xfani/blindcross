// #10 countdown — mono HH:MM:SS to windowEnds; phase label once closed.
// Wall-clock approximation (BNB blocks ~3s) — good enough for a demo badge.
import { useEffect, useState } from "react";
import { phaseName } from "../lib/chain";

export function Countdown({ windowEnds, phase }: { windowEnds: number; phase: number }) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const left = windowEnds - now;
  if (phase !== 0 || left <= 0) {
    return (
      <span className="num text-xs text-muted">
        window closed · phase {phaseName(phase)}
      </span>
    );
  }

  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  return (
    <span className="num text-sm font-bold text-accentText" aria-label="time left in window">
      {pad(h)}:{pad(m)}:{pad(s)}
    </span>
  );
}
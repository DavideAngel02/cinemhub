import { useEffect, useState } from 'react';

const FLAKES = [
  { left: '4%', size: 4, duration: 11, delay: -2, opacity: 0.55, drift: 14 },
  { left: '9%', size: 3, duration: 14, delay: -7, opacity: 0.4, drift: -12 },
  { left: '14%', size: 5, duration: 10, delay: -4, opacity: 0.65, drift: 18 },
  { left: '19%', size: 2.5, duration: 15, delay: -11, opacity: 0.35, drift: -10 },
  { left: '24%', size: 4, duration: 12, delay: -1, opacity: 0.5, drift: 12 },
  { left: '29%', size: 3.5, duration: 13, delay: -9, opacity: 0.45, drift: -16 },
  { left: '34%', size: 5, duration: 9.5, delay: -5, opacity: 0.6, drift: 15 },
  { left: '39%', size: 3, duration: 16, delay: -3, opacity: 0.35, drift: -14 },
  { left: '44%', size: 4.5, duration: 11.5, delay: -8, opacity: 0.55, drift: 10 },
  { left: '49%', size: 2.5, duration: 14.5, delay: -12, opacity: 0.4, drift: -12 },
  { left: '54%', size: 4, duration: 10.5, delay: -6, opacity: 0.6, drift: 16 },
  { left: '59%', size: 3, duration: 13.5, delay: -2.5, opacity: 0.4, drift: -15 },
  { left: '64%', size: 5, duration: 11, delay: -10, opacity: 0.65, drift: 12 },
  { left: '69%', size: 3.5, duration: 15, delay: -4.5, opacity: 0.45, drift: -10 },
  { left: '74%', size: 4, duration: 12, delay: -8.5, opacity: 0.55, drift: 18 },
  { left: '79%', size: 2.5, duration: 14, delay: -1.5, opacity: 0.35, drift: -14 },
  { left: '84%', size: 4.5, duration: 10, delay: -6.5, opacity: 0.6, drift: 13 },
  { left: '89%', size: 3, duration: 13, delay: -11.5, opacity: 0.4, drift: -16 },
  { left: '93%', size: 4, duration: 11.5, delay: -3.5, opacity: 0.55, drift: 11 },
  { left: '97%', size: 3.5, duration: 15.5, delay: -9.5, opacity: 0.45, drift: -12 },
];

// Piccoli cumuli / fiocchi posati che compaiono progressivamente nel tempo
const SETTLED_SPECKS = [
  { left: '12%', bottom: 4, size: 4, delayMs: 4000 },
  { left: '28%', bottom: 6, size: 5, delayMs: 11000 },
  { left: '46%', bottom: 5, size: 4, delayMs: 19000 },
  { left: '63%', bottom: 7, size: 5, delayMs: 28000 },
  { left: '78%', bottom: 4, size: 4, delayMs: 39000 },
  { left: '89%', bottom: 6, size: 5, delayMs: 52000 },
  { left: '37%', bottom: 8, size: 4, delayMs: 65000 },
];

export function SnowfallOverlay() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
    >
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="cinemhub-flake absolute -top-4 rounded-full bg-white"
          style={{
            left: f.left,
            width: `${f.size}px`,
            height: `${f.size}px`,
            opacity: f.opacity,
            boxShadow: '0 0 6px rgba(224, 242, 254, 0.75)',
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
            '--flake-drift': `${f.drift}px`,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Strato di neve che si accumula molto lentamente sul bordo superiore
 * della barra di ricerca (visibile anche quando la barra è sticky in alto).
 */
export function StickyBarSnowCap() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    // Parte da 0 e cresce gradualmente in ~75 secondi
    const startTimer = setTimeout(() => setProgress(1), 600);
    return () => clearTimeout(startTimer);
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-2 -top-[10px] z-10 overflow-hidden"
    >
      <div
        style={{
          transform: `scaleY(${progress})`,
          opacity: progress ? 1 : 0,
          transformOrigin: 'bottom center',
          transition: 'transform 75s linear, opacity 6s ease-out',
        }}
      >
        <svg
          viewBox="0 0 800 18"
          preserveAspectRatio="none"
          className="block h-[12px] w-full drop-shadow-[0_1px_4px_rgba(186,230,253,0.4)]"
        >
          <defs>
            <linearGradient id="cinemhubSnowGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
              <stop offset="70%" stopColor="#e0f2fe" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#bae6fd" stopOpacity="0.25" />
            </linearGradient>
          </defs>
          <path
            d="M0,18 L0,11 C38,4 72,13 115,9 C160,5 196,14 245,8 C295,2 340,12 390,9 C442,6 485,14 536,8 C584,3 632,13 680,9 C725,5 765,12 800,8 L800,18 Z"
            fill="url(#cinemhubSnowGrad)"
          />
        </svg>
      </div>
    </div>
  );
}

/**
 * Accumulo progressivo e lentissimo sul fondo dello schermo (~90 secondi)
 */
export function BottomSnowDrift() {
  const [progress, setProgress] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const startTimer = setTimeout(() => setProgress(1), 800);
    const interval = setInterval(() => {
      setElapsedMs((t) => {
        if (t >= 70000) {
          clearInterval(interval);
          return t;
        }
        return t + 2000;
      });
    }, 2000);
    return () => {
      clearTimeout(startTimer);
      clearInterval(interval);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 overflow-hidden"
    >
      <div
        className="relative"
        style={{
          transform: `scaleY(${progress})`,
          opacity: progress ? 0.95 : 0,
          transformOrigin: 'bottom center',
          transition: 'transform 90s linear, opacity 8s ease-out',
        }}
      >
        <svg
          viewBox="0 0 1200 28"
          preserveAspectRatio="none"
          className="block h-5 w-full sm:h-6"
        >
          <defs>
            <linearGradient id="cinemhubBottomSnow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f8fafc" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#cbd5e1" stopOpacity="0.28" />
            </linearGradient>
          </defs>
          <path
            d="M0,28 L0,14 C90,3 165,20 260,12 C355,4 430,21 535,13 C635,5 725,22 825,12 C920,3 1020,20 1110,11 C1150,7 1180,12 1200,14 L1200,28 Z"
            fill="url(#cinemhubBottomSnow)"
          />
        </svg>

        {SETTLED_SPECKS.map((sp, i) => (
          <span
            key={i}
            className="absolute rounded-full bg-white/80 transition-opacity duration-[3000ms]"
            style={{
              left: sp.left,
              bottom: `${sp.bottom}px`,
              width: `${sp.size}px`,
              height: `${sp.size}px`,
              opacity: elapsedMs >= sp.delayMs ? 0.85 : 0,
              boxShadow: '0 0 6px rgba(255,255,255,0.7)',
            }}
          />
        ))}
      </div>
    </div>
  );
}

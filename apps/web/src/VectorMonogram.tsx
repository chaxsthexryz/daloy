import { useEffect, useMemo, useRef, useState } from "react";

type Point = readonly [number, number];

/** Crisp geometric polygon outlines (explicit anchor vertices) for A-Z and 0-9. */
const GLYPHS: Record<string, readonly Point[]> = {
  A: [[120, 28], [204, 212], [162, 212], [146, 172], [94, 172], [78, 212], [36, 212]],
  B: [[52, 28], [154, 28], [192, 58], [192, 98], [166, 118], [198, 142], [198, 184], [160, 212], [52, 212]],
  C: [[198, 64], [164, 32], [94, 32], [46, 78], [46, 162], [94, 208], [164, 208], [198, 176], [168, 148], [146, 168], [108, 168], [86, 146], [86, 94], [108, 72], [146, 72], [168, 92]],
  D: [[50, 30], [144, 30], [194, 78], [194, 162], [144, 210], [50, 210]],
  E: [[52, 30], [192, 30], [192, 68], [94, 68], [94, 102], [174, 102], [174, 138], [94, 138], [94, 172], [192, 172], [192, 210], [52, 210]],
  F: [[52, 30], [192, 30], [192, 68], [94, 68], [94, 106], [172, 106], [172, 144], [94, 144], [94, 210], [52, 210]],
  G: [[196, 68], [160, 30], [88, 30], [44, 76], [44, 164], [88, 210], [166, 210], [198, 178], [198, 114], [124, 114], [124, 150], [158, 150], [158, 168], [104, 168], [84, 148], [84, 92], [104, 70], [148, 70], [168, 90]],
  H: [[46, 30], [90, 30], [90, 98], [150, 98], [150, 30], [194, 30], [194, 210], [150, 210], [150, 138], [90, 138], [90, 210], [46, 210]],
  I: [[64, 30], [176, 30], [176, 68], [142, 68], [142, 172], [176, 172], [176, 210], [64, 210], [64, 172], [98, 172], [98, 68], [64, 68]],
  J: [[94, 30], [186, 30], [186, 158], [146, 210], [82, 210], [48, 176], [78, 148], [100, 170], [130, 170], [144, 150], [144, 68], [94, 68]],
  K: [[48, 30], [90, 30], [90, 104], [154, 30], [200, 30], [134, 112], [204, 210], [154, 210], [104, 140], [90, 156], [90, 210], [48, 210]],
  L: [[56, 30], [98, 30], [98, 170], [192, 170], [192, 210], [56, 210]],
  M: [[36, 30], [82, 30], [120, 108], [158, 30], [204, 30], [204, 210], [164, 210], [164, 104], [130, 170], [110, 170], [76, 104], [76, 210], [36, 210]],
  N: [[46, 30], [88, 30], [154, 140], [154, 30], [194, 30], [194, 210], [152, 210], [86, 100], [86, 210], [46, 210]],
  O: [[88, 30], [152, 30], [198, 76], [198, 164], [152, 210], [88, 210], [42, 164], [42, 76]],
  P: [[52, 30], [156, 30], [196, 68], [196, 116], [156, 152], [94, 152], [94, 210], [52, 210]],
  Q: [[86, 30], [154, 30], [196, 74], [196, 158], [174, 182], [204, 210], [166, 210], [146, 194], [86, 194], [44, 152], [44, 74]],
  R: [[50, 30], [154, 30], [194, 66], [194, 112], [160, 144], [200, 210], [152, 210], [118, 150], [92, 150], [92, 210], [50, 210]],
  S: [[188, 62], [158, 30], [82, 30], [48, 64], [48, 104], [82, 134], [148, 144], [156, 154], [156, 166], [144, 174], [94, 174], [74, 154], [44, 180], [78, 210], [160, 210], [196, 174], [196, 134], [160, 104], [96, 94], [88, 84], [88, 74], [100, 66], [146, 66], [162, 84]],
  T: [[36, 30], [204, 30], [204, 70], [142, 70], [142, 210], [98, 210], [98, 70], [36, 70]],
  U: [[48, 30], [90, 30], [90, 152], [106, 170], [134, 170], [150, 152], [150, 30], [192, 30], [192, 164], [152, 210], [88, 210], [48, 164]],
  V: [[36, 30], [82, 30], [120, 152], [158, 30], [204, 30], [144, 210], [96, 210]],
  W: [[24, 30], [66, 30], [86, 144], [110, 72], [130, 72], [154, 144], [174, 30], [216, 30], [178, 210], [138, 210], [120, 144], [102, 210], [62, 210]],
  X: [[38, 30], [86, 30], [120, 86], [154, 30], [202, 30], [146, 118], [204, 210], [156, 210], [120, 150], [84, 210], [36, 210], [94, 118]],
  Y: [[36, 30], [84, 30], [120, 100], [156, 30], [204, 30], [142, 138], [142, 210], [98, 210], [98, 138]],
  Z: [[46, 30], [194, 30], [194, 68], [102, 172], [196, 172], [196, 210], [44, 210], [44, 172], [136, 68], [46, 68]],
  0: [[84, 30], [156, 30], [196, 70], [196, 170], [156, 210], [84, 210], [44, 170], [44, 70]],
  1: [[88, 30], [144, 30], [144, 172], [182, 172], [182, 210], [58, 210], [58, 172], [100, 172], [100, 72], [68, 92], [50, 62]],
  2: [[52, 66], [88, 30], [160, 30], [194, 68], [194, 112], [106, 172], [194, 172], [194, 210], [46, 210], [46, 172], [148, 102], [148, 72], [102, 72], [80, 94]],
  3: [[52, 30], [176, 30], [196, 66], [196, 104], [164, 120], [196, 140], [196, 178], [166, 210], [52, 210], [52, 172], [148, 172], [148, 140], [94, 140], [94, 102], [148, 102], [148, 68], [52, 68]],
  4: [[124, 30], [174, 30], [174, 134], [202, 134], [202, 172], [174, 172], [174, 210], [132, 210], [132, 172], [40, 172], [40, 136]],
  5: [[56, 30], [188, 30], [188, 68], [96, 68], [96, 100], [164, 100], [196, 134], [196, 178], [160, 210], [52, 210], [52, 172], [150, 172], [150, 138], [56, 138]],
  6: [[170, 30], [88, 30], [46, 76], [46, 172], [86, 210], [164, 210], [196, 174], [196, 132], [160, 100], [92, 100], [92, 72], [170, 72]],
  7: [[46, 30], [196, 30], [196, 66], [118, 210], [72, 210], [142, 70], [46, 70]],
  8: [[84, 30], [156, 30], [192, 66], [192, 104], [166, 120], [196, 140], [196, 176], [156, 210], [84, 210], [44, 176], [44, 140], [74, 120], [48, 104], [48, 66]],
  9: [[84, 30], [158, 30], [196, 68], [196, 166], [152, 210], [68, 210], [68, 170], [148, 170], [148, 138], [80, 138], [46, 104], [46, 68]],
};

/** Inner counter polygons for glyphs with enclosed cutouts so even-odd fill leaves true holes. */
const COUNTERS: Record<string, readonly (readonly Point[])[]> = {
  A: [[[120, 86], [138, 134], [102, 134]]],
  B: [[[92, 64], [142, 64], [154, 78], [154, 96], [142, 106], [92, 106]], [[92, 134], [148, 134], [158, 148], [158, 168], [146, 176], [92, 176]]],
  D: [[[92, 68], [132, 68], [154, 90], [154, 150], [132, 172], [92, 172]]],
  O: [[[104, 68], [136, 68], [158, 90], [158, 150], [136, 172], [104, 172], [82, 150], [82, 90]]],
  P: [[[94, 66], [142, 66], [156, 78], [156, 104], [142, 116], [94, 116]]],
  Q: [[[102, 68], [138, 68], [156, 86], [156, 140], [138, 156], [102, 156], [84, 140], [84, 86]]],
  R: [[[92, 66], [140, 66], [154, 78], [154, 104], [140, 114], [92, 114]]],
  0: [[[102, 68], [138, 68], [156, 86], [156, 154], [138, 172], [102, 172], [84, 154], [84, 86]]],
  4: [[[132, 82], [132, 134], [86, 134]]],
  6: [[[92, 136], [144, 136], [156, 148], [156, 164], [144, 174], [92, 174]]],
  8: [[[100, 64], [140, 64], [152, 76], [152, 98], [138, 108], [102, 108], [88, 98], [88, 76]], [[98, 134], [142, 134], [156, 148], [156, 166], [142, 176], [98, 176], [84, 166], [84, 148]]],
  9: [[[98, 66], [142, 66], [156, 78], [156, 98], [142, 108], [98, 108], [86, 98], [86, 78]]],
};

const DRAW_MS = 1150;

type Guide = {
  pos: number;
  appearAt: number;
};

type Geometry = {
  pts: readonly Point[];
  d: string;
  fillD: string;
  counters: readonly { d: string; pts: readonly Point[] }[];
  cumLen: number[];
  totalLen: number;
  vGuides: Guide[];
  hGuides: Guide[];
};

function polyPath(pts: readonly Point[]): string {
  return `M ${pts.map((p) => `${p[0]} ${p[1]}`).join(" L ")} Z`;
}

function collectGuides(pts: readonly Point[], cumLen: number[], totalLen: number, axis: 0 | 1): Guide[] {
  const entries = pts
    .map((p, i) => ({ pos: p[axis], appearAt: cumLen[i]! / totalLen }))
    .sort((a, b) => a.pos - b.pos);
  const groups: Guide[] = [];
  for (const item of entries) {
    const prev = groups[groups.length - 1];
    if (prev && Math.abs(item.pos - prev.pos) < 14) {
      prev.appearAt = Math.min(prev.appearAt, item.appearAt);
    } else {
      groups.push({ pos: item.pos, appearAt: item.appearAt });
    }
  }
  return groups.slice(0, 5);
}

function buildGeometry(pts: readonly Point[], holes: readonly (readonly Point[])[]): Geometry {
  const cumLen: number[] = [0];
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    acc += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumLen.push(acc);
  }
  const totalLen = Math.max(1, acc);
  const d = polyPath(pts);
  const counters = holes.map((h) => ({ d: polyPath(h), pts: h }));
  const fillD = [d, ...counters.map((c) => c.d)].join(" ");
  return {
    pts,
    d,
    fillD,
    counters,
    cumLen,
    totalLen,
    vGuides: collectGuides(pts, cumLen, totalLen, 0),
    hGuides: collectGuides(pts, cumLen, totalLen, 1),
  };
}

function pointAtProgress(geom: Geometry, p: number): Point {
  const target = Math.max(0, Math.min(1, p)) * geom.totalLen;
  for (let i = 0; i < geom.pts.length; i++) {
    const start = geom.cumLen[i]!;
    const end = geom.cumLen[i + 1]!;
    if (target <= end || i === geom.pts.length - 1) {
      const a = geom.pts[i]!;
      const b = geom.pts[(i + 1) % geom.pts.length]!;
      const seg = Math.max(0.001, end - start);
      const t = Math.max(0, Math.min(1, (target - start) / seg));
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }
  return geom.pts[0]!;
}

/**
 * Oversized cropped geometric monogram drawn sequentially from node 1 around the perimeter to finish,
 * with soft light-blue fill.
 */
export function VectorMonogram({ letter }: { letter: string }) {
  const ch = letter.trim().charAt(0).toUpperCase();
  const pts = ch ? (GLYPHS[ch] ?? null) : null;
  const geom = useMemo(() => (pts ? buildGeometry(pts, COUNTERS[ch] ?? []) : null), [pts, ch]);
  const [progress, setProgress] = useState(1);
  const lastCharRef = useRef("");

  useEffect(() => {
    if (!geom || !ch) {
      lastCharRef.current = "";
      setProgress(0);
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (reduced) {
      lastCharRef.current = ch;
      setProgress(1);
      return;
    }
    if (lastCharRef.current === ch) return;
    lastCharRef.current = ch;
    setProgress(0);
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const elapsed = now - t0;
      const linear = Math.min(1, elapsed / DRAW_MS);
      const eased = 1 - Math.pow(1 - linear, 2.2);
      setProgress(eased);
      if (linear < 1) raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [ch, geom]);

  if (!geom) return null;

  const tip = pointAtProgress(geom, progress);
  const done = progress >= 0.995;

  return (
    <div className="vm-wrap" data-letter={ch}>
      <svg
        className="vm-svg"
        viewBox="24 14 146 164"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <g className="vm-guides">
          {geom.vGuides.map((g, idx) => {
            if (progress + 0.001 < g.appearAt) return null;
            const alpha = Math.min(1, (progress - g.appearAt + 0.02) / 0.14);
            return <line key={`vx-${idx}`} className="vm-guide" x1={g.pos} y1={0} x2={g.pos} y2={240} style={{ opacity: alpha }} />;
          })}
          {geom.hGuides.map((g, idx) => {
            if (progress + 0.001 < g.appearAt) return null;
            const alpha = Math.min(1, (progress - g.appearAt + 0.02) / 0.14);
            return <line key={`hy-${idx}`} className="vm-guide" x1={0} y1={g.pos} x2={240} y2={g.pos} style={{ opacity: alpha }} />;
          })}
          {geom.vGuides.length >= 2 && geom.hGuides.length >= 1 && (() => {
            const x1 = geom.vGuides[0]!;
            const x2 = geom.vGuides[1]!;
            const y = geom.hGuides[0]!;
            const gate = Math.max(x1.appearAt, x2.appearAt, y.appearAt);
            if (progress + 0.001 < gate) return null;
            const alpha = Math.min(1, (progress - gate + 0.02) / 0.14);
            const ySpan = Math.max(8, y.pos - 8);
            return (
              <g style={{ opacity: alpha }}>
                <line className="vm-tick" x1={x1.pos} y1={ySpan} x2={x2.pos} y2={ySpan} />
                <line className="vm-tick" x1={x1.pos} y1={ySpan - 2.5} x2={x1.pos} y2={ySpan + 2.5} />
                <line className="vm-tick" x1={x2.pos} y1={ySpan - 2.5} x2={x2.pos} y2={ySpan + 2.5} />
              </g>
            );
          })()}
        </g>
        <path
          className="vm-fill"
          d={geom.fillD}
          fillRule="evenodd"
          style={{ opacity: progress >= 0.85 ? 1 : 0 }}
        />
        <path
          className="vm-path"
          d={geom.d}
          strokeDasharray={geom.totalLen}
          strokeDashoffset={geom.totalLen * (1 - progress)}
        />
        {progress >= 0.72 && geom.counters.map((c, idx) => (
          <path key={`c-${idx}`} className="vm-path vm-counter-path" d={c.d} />
        ))}
        {geom.pts.map((pt, i) => {
          const threshold = geom.cumLen[i]! / geom.totalLen;
          if (progress + 0.001 < threshold) return null;
          return <circle key={i} className="vm-node" cx={pt[0]} cy={pt[1]} r="2.8" />;
        })}
        {progress >= 0.85 && geom.counters.flatMap((c, ci) =>
          c.pts.map((pt, pi) => (
            <circle key={`cn-${ci}-${pi}`} className="vm-node" cx={pt[0]} cy={pt[1]} r="2.4" />
          )),
        )}
        {!done && <circle className="vm-cursor" cx={tip[0]} cy={tip[1]} r="3.4" />}
      </svg>
    </div>
  );
}

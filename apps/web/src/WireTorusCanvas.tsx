import { useEffect, useRef } from "react";

const MAJOR_SEGMENTS = 28;
const MINOR_SEGMENTS = 14;
const MAJOR_RADIUS = 1.0;
const MINOR_RADIUS = 0.44;
const FOV = 2.4;
const TRANSITION_MS = 1800;

type Point3D = { x: number; y: number; z: number };
type Quad = { p: [number, number, number, number]; avgZ: number };
type CameraPreset = {
  name: string;
  cx: number;
  cy: number;
  scale: number;
  rx: number;
  rz: number;
  camZ: number;
  close: boolean;
};

const CAMERA_PRESETS: readonly CameraPreset[] = [
  { name: "hero", cx: 0.56, cy: 0.50, scale: 0.72, rx: 0.82, rz: -0.22, camZ: 3.05, close: false },
  { name: "close-rim", cx: 0.66, cy: 0.46, scale: 1.08, rx: 0.94, rz: -0.34, camZ: 2.38, close: true },
  { name: "low-sweep", cx: 0.58, cy: 0.54, scale: 0.78, rx: 1.08, rz: 0.14, camZ: 2.95, close: false },
  { name: "close-tunnel", cx: 0.62, cy: 0.52, scale: 1.14, rx: 0.62, rz: 0.24, camZ: 2.28, close: true },
  { name: "side-glide", cx: 0.64, cy: 0.48, scale: 0.82, rx: 0.48, rz: -0.36, camZ: 2.86, close: false },
  { name: "high-arch", cx: 0.54, cy: 0.56, scale: 1.04, rx: 1.18, rz: -0.14, camZ: 2.42, close: true },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function pickNextPreset(currentIndex: number): number {
  const curClose = CAMERA_PRESETS[currentIndex]!.close;
  const preferred = CAMERA_PRESETS.map((p, i) => ({ p, i })).filter(
    (entry) => entry.i !== currentIndex && entry.p.close !== curClose,
  );
  const pool =
    preferred.length > 0
      ? preferred
      : CAMERA_PRESETS.map((p, i) => ({ p, i })).filter((entry) => entry.i !== currentIndex);
  return pool[Math.floor(Math.random() * pool.length)]!.i;
}

function rotatePoint(x: number, y: number, z: number, cosX: number, sinX: number, cosY: number, sinY: number, cosZ: number, sinZ: number): Point3D {
  const x1 = x * cosY + z * sinY;
  const z1 = -x * sinY + z * cosY;
  const y2 = y * cosX - z1 * sinX;
  const z2 = y * sinX + z1 * cosX;
  const x3 = x1 * cosZ - y2 * sinZ;
  const y3 = x1 * sinZ + y2 * cosZ;
  return { x: x3, y: y3, z: z2 };
}

/**
 * Full-bleed 3D faceted blue wireframe torus over a pure black canvas with organic random camera & close-up transitions.
 */
export function WireTorusCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const vertices: Point3D[] = [];
    for (let u = 0; u < MAJOR_SEGMENTS; u++) {
      const phi = (u / MAJOR_SEGMENTS) * Math.PI * 2;
      const cosPhi = Math.cos(phi);
      const sinPhi = Math.sin(phi);
      for (let v = 0; v < MINOR_SEGMENTS; v++) {
        const theta = (v / MINOR_SEGMENTS) * Math.PI * 2;
        const cosTheta = Math.cos(theta);
        const sinTheta = Math.sin(theta);
        const ring = MAJOR_RADIUS + MINOR_RADIUS * cosTheta;
        vertices.push({
          x: ring * cosPhi,
          y: MINOR_RADIUS * sinTheta,
          z: ring * sinPhi,
        });
      }
    }

    const indices: [number, number, number, number][] = [];
    for (let u = 0; u < MAJOR_SEGMENTS; u++) {
      const uNext = (u + 1) % MAJOR_SEGMENTS;
      for (let v = 0; v < MINOR_SEGMENTS; v++) {
        const vNext = (v + 1) % MINOR_SEGMENTS;
        indices.push([
          u * MINOR_SEGMENTS + v,
          uNext * MINOR_SEGMENTS + v,
          uNext * MINOR_SEGMENTS + vNext,
          u * MINOR_SEGMENTS + vNext,
        ]);
      }
    }

    let width = 0;
    let height = 0;
    let dpr = 1;

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const nextW = rect.width || canvas.parentElement?.clientWidth || 720;
      const nextH = rect.height || canvas.parentElement?.clientHeight || 860;
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      if (nextW === width && nextH === height && nextDpr === dpr) return;
      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawWithCamera = (elapsedMs: number, cam: { cx: number; cy: number; scale: number; rx: number; rz: number; camZ: number }) => {
      if (width <= 0 || height <= 0) syncSize();

      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);

      const ry = elapsedMs * 0.00028;
      const rx = cam.rx + Math.sin(elapsedMs * 0.00018) * 0.08;
      const rz = cam.rz;

      const cosX = Math.cos(rx);
      const sinX = Math.sin(rx);
      const cosY = Math.cos(ry);
      const sinY = Math.sin(ry);
      const cosZ = Math.cos(rz);
      const sinZ = Math.sin(rz);

      const cx = width * cam.cx;
      const cy = height * cam.cy;
      const scale = Math.min(width, height) * cam.scale;

      const transformed: Point3D[] = new Array(vertices.length);
      const projX = new Float64Array(vertices.length);
      const projY = new Float64Array(vertices.length);
      const depthNorm = new Float64Array(vertices.length);

      for (let i = 0; i < vertices.length; i++) {
        const v = vertices[i]!;
        const p = rotatePoint(v.x, v.y, v.z, cosX, sinX, cosY, sinY, cosZ, sinZ);
        transformed[i] = p;
        const perspective = FOV / Math.max(0.45, cam.camZ - p.z);
        projX[i] = cx + p.x * perspective * scale;
        projY[i] = cy - p.y * perspective * scale;
        depthNorm[i] = Math.max(0, Math.min(1, (p.z + 1.45) / 2.9));
      }

      const quads: Quad[] = new Array(indices.length);
      for (let i = 0; i < indices.length; i++) {
        const quad = indices[i]!;
        const avgZ =
          (transformed[quad[0]]!.z +
            transformed[quad[1]]!.z +
            transformed[quad[2]]!.z +
            transformed[quad[3]]!.z) *
          0.25;
        quads[i] = { p: quad, avgZ };
      }
      quads.sort((q1, q2) => q1.avgZ - q2.avgZ);

      for (let i = 0; i < quads.length; i++) {
        const [a, b, c, dIdx] = quads[i]!.p;
        const d = Math.max(0, Math.min(1, (quads[i]!.avgZ + 1.45) / 2.9));

        ctx.beginPath();
        ctx.moveTo(projX[a]!, projY[a]!);
        ctx.lineTo(projX[b]!, projY[b]!);
        ctx.lineTo(projX[c]!, projY[c]!);
        ctx.lineTo(projX[dIdx]!, projY[dIdx]!);
        ctx.closePath();

        ctx.fillStyle = `rgba(10, 28, 62, ${(0.14 + d * 0.24).toFixed(3)})`;
        ctx.fill();

        const r = Math.round(43 + d * (116 - 43));
        const g = Math.round(80 + d * (178 - 80));
        const bl = Math.round(191 + d * (255 - 191));
        const strokeAlpha = 0.14 + d * 0.58;
        ctx.lineWidth = 0.7 + d * 0.55;
        ctx.strokeStyle = `rgba(${r}, ${g}, ${bl}, ${strokeAlpha.toFixed(3)})`;
        ctx.stroke();
      }

      for (let i = 0; i < vertices.length; i++) {
        const d = depthNorm[i]!;
        if (d <= 0.45) continue;
        const px = projX[i]!;
        const py = projY[i]!;
        const dotAlpha = Math.min(0.9, 0.25 + d * 0.65);

        ctx.beginPath();
        ctx.arc(px, py, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(96, 165, 250, ${(dotAlpha * 0.22).toFixed(3)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(px, py, 1.25, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(147, 197, 253, ${dotAlpha.toFixed(3)})`;
        ctx.fill();
      }
    };

    const hero = CAMERA_PRESETS[0]!;
    syncSize();
    drawWithCamera(0, hero);

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            syncSize();
            if (reduced) drawWithCamera(0, hero);
          })
        : null;
    observer?.observe(canvas);

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (reduced) {
      return () => observer?.disconnect();
    }

    let fromIdx = 0;
    let toIdx = 0;
    let transitionStart = 0;
    let transitioning = false;
    const t0 = performance.now();
    let holdUntil = t0 + 2600 + Math.random() * 2200;

    let raf = 0;
    const tick = (now: number) => {
      if (!transitioning && now >= holdUntil) {
        toIdx = pickNextPreset(fromIdx);
        transitionStart = now;
        transitioning = true;
      }

      let cam = CAMERA_PRESETS[fromIdx]!;
      if (transitioning) {
        const rawT = Math.min(1, (now - transitionStart) / TRANSITION_MS);
        const k = easeInOutCubic(rawT);
        const a = CAMERA_PRESETS[fromIdx]!;
        const b = CAMERA_PRESETS[toIdx]!;
        cam = {
          name: b.name,
          cx: lerp(a.cx, b.cx, k),
          cy: lerp(a.cy, b.cy, k),
          scale: lerp(a.scale, b.scale, k),
          rx: lerp(a.rx, b.rx, k),
          rz: lerp(a.rz, b.rz, k),
          camZ: lerp(a.camZ, b.camZ, k),
          close: b.close,
        };
        if (rawT >= 1) {
          fromIdx = toIdx;
          transitioning = false;
          holdUntil = now + 2800 + Math.random() * 2800;
        }
      }

      drawWithCamera(now - t0, cam);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);

    return () => {
      observer?.disconnect();
      window.cancelAnimationFrame(raf);
    };
  }, []);

  return <canvas ref={canvasRef} className="wt-canvas" aria-hidden="true" data-slot="wire-torus" />;
}

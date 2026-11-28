import { useEffect, useRef } from "react";

const MAJOR_SEGMENTS = 28;
const MINOR_SEGMENTS = 14;
const MAJOR_RADIUS = 1.0;
const MINOR_RADIUS = 0.44;
const CAMERA_Z = 3.2;
const FOV = 2.4;

type Point3D = { x: number; y: number; z: number };
type Quad = { p: [number, number, number, number]; avgZ: number };

function rotatePoint(x: number, y: number, z: number, cosX: number, sinX: number, cosY: number, sinY: number, cosZ: number, sinZ: number): Point3D {
  // Y rotation
  const x1 = x * cosY + z * sinY;
  const z1 = -x * sinY + z * cosY;
  // X rotation
  const y2 = y * cosX - z1 * sinX;
  const z2 = y * sinX + z1 * cosX;
  // Z rotation
  const x3 = x1 * cosZ - y2 * sinZ;
  const y3 = x1 * sinZ + y2 * cosZ;
  return { x: x3, y: y3, z: z2 };
}

/**
 * Full-bleed 3D faceted blue wireframe torus over a pure black canvas.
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
        const a = u * MINOR_SEGMENTS + v;
        const b = uNext * MINOR_SEGMENTS + v;
        const c = uNext * MINOR_SEGMENTS + vNext;
        const d = u * MINOR_SEGMENTS + vNext;
        indices.push([a, b, c, d]);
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

    const drawFrame = (elapsedMs: number) => {
      if (width <= 0 || height <= 0) syncSize();

      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);

      const ry = elapsedMs * 0.00028;
      const rx = 0.68 + Math.sin(elapsedMs * 0.00018) * 0.16;
      const rz = -0.28;

      const cosX = Math.cos(rx);
      const sinX = Math.sin(rx);
      const cosY = Math.cos(ry);
      const sinY = Math.sin(ry);
      const cosZ = Math.cos(rz);
      const sinZ = Math.sin(rz);

      const cx = width * 0.62;
      const cy = height * 0.5;
      const scale = Math.min(width, height) * 0.62;

      const transformed: Point3D[] = new Array(vertices.length);
      const projX = new Float64Array(vertices.length);
      const projY = new Float64Array(vertices.length);
      const depthNorm = new Float64Array(vertices.length);

      for (let i = 0; i < vertices.length; i++) {
        const v = vertices[i]!;
        const p = rotatePoint(v.x, v.y, v.z, cosX, sinX, cosY, sinY, cosZ, sinZ);
        transformed[i] = p;
        const perspective = FOV / Math.max(0.4, CAMERA_Z - p.z);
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

    syncSize();
    drawFrame(0);

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            syncSize();
            if (reduced) drawFrame(0);
          })
        : null;
    observer?.observe(canvas);

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (reduced) {
      return () => observer?.disconnect();
    }

    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      drawFrame(now - t0);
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
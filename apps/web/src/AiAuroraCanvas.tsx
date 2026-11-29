import { useEffect, useRef } from "react";

type IconKind = "bolt" | "mail" | "sparkle" | "calendar" | "chat" | "link";

type DriftingIcon = {
  kind: IconKind;
  xFrac: number;
  yFrac: number;
  vx: number;
  vy: number;
  phase: number;
  size: number;
  alpha: number;
};

const ICON_KINDS: readonly IconKind[] = ["bolt", "mail", "sparkle", "calendar", "chat", "link"];

const DRIFTING_ICONS: readonly DriftingIcon[] = Array.from({ length: 16 }, (_, i) => ({
  kind: ICON_KINDS[i % ICON_KINDS.length]!,
  xFrac: ((i * 37 + 11) % 92) / 100 + 0.04,
  yFrac: ((i * 53 + 19) % 80) / 100 + 0.1,
  vx: (i % 2 === 0 ? 1 : -1) * (0.000012 + (i % 4) * 0.000004),
  vy: ((i % 3) - 1) * 0.000008,
  phase: i * 1.15,
  size: 13 + (i % 3) * 2,
  alpha: 0.15 + ((i * 3) % 5) * 0.038,
}));

function isDarkMode(): boolean {
  if (typeof document === "undefined") return false;
  const theme = document.documentElement.dataset.theme;
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

function drawMicroIcon(
  ctx: CanvasRenderingContext2D,
  kind: IconKind,
  cx: number,
  cy: number,
  size: number,
  rot: number,
) {
  const r = size * 0.5;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.beginPath();

  switch (kind) {
    case "bolt":
      ctx.moveTo(r * 0.12, -r * 0.9);
      ctx.lineTo(-r * 0.55, r * 0.08);
      ctx.lineTo(r * 0.02, r * 0.08);
      ctx.lineTo(-r * 0.15, r * 0.9);
      ctx.lineTo(r * 0.58, -r * 0.1);
      ctx.lineTo(r * 0.02, -r * 0.1);
      ctx.closePath();
      break;
    case "mail":
      ctx.roundRect(-r * 0.8, -r * 0.55, r * 1.6, r * 1.1, 2);
      ctx.moveTo(-r * 0.78, -r * 0.48);
      ctx.lineTo(0, r * 0.08);
      ctx.lineTo(r * 0.78, -r * 0.48);
      break;
    case "sparkle":
      ctx.moveTo(0, -r * 0.9);
      ctx.quadraticCurveTo(0, 0, r * 0.9, 0);
      ctx.quadraticCurveTo(0, 0, 0, r * 0.9);
      ctx.quadraticCurveTo(0, 0, -r * 0.9, 0);
      ctx.quadraticCurveTo(0, 0, 0, -r * 0.9);
      break;
    case "calendar":
      ctx.roundRect(-r * 0.72, -r * 0.62, r * 1.44, r * 1.32, 2);
      ctx.moveTo(-r * 0.72, -r * 0.18);
      ctx.lineTo(r * 0.72, -r * 0.18);
      ctx.moveTo(-r * 0.36, -r * 0.82);
      ctx.lineTo(-r * 0.36, -r * 0.44);
      ctx.moveTo(r * 0.36, -r * 0.82);
      ctx.lineTo(r * 0.36, -r * 0.44);
      break;
    case "chat":
      ctx.moveTo(-r * 0.72, -r * 0.58);
      ctx.lineTo(r * 0.72, -r * 0.58);
      ctx.quadraticCurveTo(r * 0.85, -r * 0.58, r * 0.85, -r * 0.42);
      ctx.lineTo(r * 0.85, r * 0.25);
      ctx.quadraticCurveTo(r * 0.85, r * 0.4, r * 0.72, r * 0.4);
      ctx.lineTo(-r * 0.18, r * 0.4);
      ctx.lineTo(-r * 0.62, r * 0.78);
      ctx.lineTo(-r * 0.54, r * 0.4);
      ctx.lineTo(-r * 0.72, r * 0.4);
      ctx.quadraticCurveTo(-r * 0.85, r * 0.4, -r * 0.85, r * 0.25);
      ctx.lineTo(-r * 0.85, -r * 0.42);
      ctx.quadraticCurveTo(-r * 0.85, -r * 0.58, -r * 0.72, -r * 0.58);
      break;
    case "link":
      ctx.arc(-r * 0.28, 0, r * 0.42, 0, Math.PI * 2);
      ctx.moveTo(r * 0.7, 0);
      ctx.arc(r * 0.28, 0, r * 0.42, 0, Math.PI * 2);
      break;
  }

  ctx.stroke();
  ctx.restore();
}

/**
 * Full-bleed white-and-blue (or dark cobalt in dark theme) aurora curtains, stippled blue wave,
 * and slowly drifting micro-icons behind Build with AI.
 */
export function AiAuroraCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let dark = isDarkMode();

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const nextW = rect.width || canvas.parentElement?.clientWidth || 1000;
      const nextH = rect.height || canvas.parentElement?.clientHeight || 820;
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      if (nextW === width && nextH === height && nextDpr === dpr) return;
      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (ms: number) => {
      if (width <= 0 || height <= 0) syncSize();
      const t = ms * 0.00045;

      // 1. Theme-aligned base canvas
      ctx.fillStyle = dark ? "#09090b" : "#ffffff";
      ctx.fillRect(0, 0, width, height);

      // 2. Softly undulating aurora ribbons
      const curtains = dark
        ? [
            { bx: 0.24, by: 0.34, rx: 0.48, ry: 0.36, sp: 0.9, ph: 0.2, c0: "rgba(43, 80, 191, 0.30)", c1: "rgba(43, 80, 191, 0)" },
            { bx: 0.72, by: 0.42, rx: 0.52, ry: 0.38, sp: 0.72, ph: 1.8, c0: "rgba(37, 99, 235, 0.24)", c1: "rgba(37, 99, 235, 0)" },
            { bx: 0.48, by: 0.72, rx: 0.58, ry: 0.34, sp: 1.05, ph: 3.1, c0: "rgba(56, 189, 248, 0.16)", c1: "rgba(56, 189, 248, 0)" },
            { bx: 0.84, by: 0.18, rx: 0.42, ry: 0.30, sp: 0.85, ph: 4.4, c0: "rgba(96, 165, 250, 0.18)", c1: "rgba(96, 165, 250, 0)" },
          ]
        : [
            { bx: 0.22, by: 0.32, rx: 0.52, ry: 0.38, sp: 0.9, ph: 0.2, c0: "rgba(43, 80, 191, 0.14)", c1: "rgba(43, 80, 191, 0)" },
            { bx: 0.74, by: 0.42, rx: 0.56, ry: 0.40, sp: 0.72, ph: 1.8, c0: "rgba(59, 130, 246, 0.16)", c1: "rgba(59, 130, 246, 0)" },
            { bx: 0.48, by: 0.74, rx: 0.62, ry: 0.36, sp: 1.05, ph: 3.1, c0: "rgba(147, 197, 253, 0.24)", c1: "rgba(147, 197, 253, 0)" },
            { bx: 0.82, by: 0.18, rx: 0.46, ry: 0.32, sp: 0.85, ph: 4.4, c0: "rgba(191, 219, 254, 0.26)", c1: "rgba(191, 219, 254, 0)" },
          ];

      for (const cur of curtains) {
        const cx = (cur.bx + Math.sin(t * cur.sp + cur.ph) * 0.08) * width;
        const cy = (cur.by + Math.cos(t * cur.sp * 0.8 + cur.ph) * 0.07) * height;
        const rad = Math.max(width, height) * cur.rx;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, cur.ry / cur.rx);
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
        grad.addColorStop(0, cur.c0);
        grad.addColorStop(1, cur.c1);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3. Stippled undulating blue dot-wave mesh across the middle band
      const cols = Math.max(28, Math.round(width / 22));
      const rows = 9;
      for (let r = 0; r < rows; r++) {
        const vNorm = r / (rows - 1);
        for (let c = 0; c <= cols; c++) {
          const uNorm = c / cols;
          const px = uNorm * width;
          const wave =
            Math.sin(uNorm * 5.2 + t * 1.15 + vNorm * 0.9) * (height * 0.045) +
            Math.cos(uNorm * 3.1 - t * 0.8 + vNorm * 1.4) * (height * 0.025);
          const py = height * (0.34 + vNorm * 0.42) + wave;
          const crest = 0.5 + 0.5 * Math.sin(uNorm * 4.5 + vNorm * 2.1 + t * 0.9);
          const dotAlpha = (dark ? 0.14 : 0.11) + crest * (dark ? 0.22 : 0.18);
          ctx.fillStyle = dark
            ? `rgba(147, 197, 253, ${dotAlpha.toFixed(3)})`
            : `rgba(43, 80, 191, ${dotAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, 1.05 + crest * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Moving little vector micro-icons drifting along the aurora currents
      ctx.lineWidth = 1.35;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 0; i < DRIFTING_ICONS.length; i++) {
        const ic = DRIFTING_ICONS[i]!;
        const xNorm = ((ic.xFrac + ms * ic.vx + 10) % 1.08) - 0.04;
        const yBase = ic.yFrac + Math.sin(t * 1.2 + ic.phase) * 0.045 + ((ms * ic.vy) % 0.12);
        const yNorm = ((yBase % 0.88) + 0.88) % 0.88 + 0.06;
        const px = xNorm * width;
        const py = yNorm * height;
        const rot = Math.sin(t * 0.9 + ic.phase) * 0.24;
        const a = dark ? ic.alpha + 0.04 : ic.alpha;
        ctx.strokeStyle = dark
          ? (i % 2 === 0 ? `rgba(147, 197, 253, ${a.toFixed(3)})` : `rgba(96, 165, 250, ${a.toFixed(3)})`)
          : (i % 2 === 0 ? `rgba(43, 80, 191, ${a.toFixed(3)})` : `rgba(59, 130, 246, ${a.toFixed(3)})`);
        drawMicroIcon(ctx, ic.kind, px, py, ic.size, rot);
      }
    };

    syncSize();
    drawFrame(1400);

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            syncSize();
            if (reduced) drawFrame(1400);
          })
        : null;
    ro?.observe(canvas);

    const themeObs = new MutationObserver(() => {
      dark = isDarkMode();
      if (reduced) drawFrame(1400);
    });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const mql = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onScheme = () => {
      dark = isDarkMode();
      if (reduced) drawFrame(1400);
    };
    mql?.addEventListener?.("change", onScheme);

    if (reduced) {
      return () => {
        ro?.disconnect();
        themeObs.disconnect();
        mql?.removeEventListener?.("change", onScheme);
      };
    }

    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      drawFrame(1400 + (now - t0));
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);

    return () => {
      ro?.disconnect();
      themeObs.disconnect();
      mql?.removeEventListener?.("change", onScheme);
      window.cancelAnimationFrame(raf);
    };
  }, []);

  return <canvas ref={canvasRef} className="ai-aurora-canvas" aria-hidden="true" data-slot="ai-aurora" />;
}

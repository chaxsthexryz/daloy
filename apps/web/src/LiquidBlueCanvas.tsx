import { useEffect, useRef } from "react";

const VERT_SRC = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
uniform vec2 u_res;
uniform float u_time;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.82, -0.57, 0.57, 0.82);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 1.92 + vec2(1.7, 2.3);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / max(u_res, vec2(1.0));
  vec2 p = vec2((uv.x - 0.5) * (u_res.x / max(u_res.y, 1.0)), uv.y - 0.5) * 2.15;

  float t = u_time * 0.13;
  vec2 q = vec2(
    fbm(p + vec2(t * 0.6, -t * 0.4)),
    fbm(p + vec2(4.2 - t * 0.35, 1.8 + t * 0.5))
  );
  vec2 r = vec2(
    fbm(p + 2.3 * q + vec2(1.7, 9.2) + 0.16 * t),
    fbm(p + 2.3 * q + vec2(8.3, 2.8) - 0.14 * t)
  );

  float f = fbm(p + 1.85 * r + vec2(sin(t * 0.45), cos(t * 0.35)) * 0.4);
  float ridge = pow(clamp(f * 1.15 - 0.15, 0.0, 1.0), 1.45);
  float glow = smoothstep(0.32, 0.92, length(r) * 0.72 + f * 0.42);

  vec3 abyss = vec3(0.0, 0.024, 0.102);   // #00061a
  vec3 navy = vec3(0.004, 0.094, 0.278);  // #011847
  vec3 royal = vec3(0.016, 0.220, 0.522); // #043885
  vec3 cobalt = vec3(0.055, 0.361, 0.769);// #0e5cc4
  vec3 crest = vec3(0.145, 0.482, 0.910); // #257be8

  vec3 col = mix(abyss, navy, smoothstep(0.05, 0.42, f));
  col = mix(col, royal, smoothstep(0.32, 0.70, ridge));
  col = mix(col, cobalt, smoothstep(0.50, 0.86, glow) * 0.85);
  col += crest * smoothstep(0.74, 0.98, ridge) * 0.42;

  gl_FragColor = vec4(col, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Full-bleed billowing dark-navy and electric-cobalt liquid silk wave backdrop for Onboarding Step 3.
 */
export function LiquidBlueCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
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
    };

    syncSize();

    const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
    if (gl) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const program = vs && fs ? gl.createProgram() : null;
      if (program && vs && fs) {
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
          gl.useProgram(program);
          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
          const aPos = gl.getAttribLocation(program, "a_pos");
          gl.enableVertexAttribArray(aPos);
          gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

          const uRes = gl.getUniformLocation(program, "u_res");
          const uTime = gl.getUniformLocation(program, "u_time");

          const renderGl = (seconds: number) => {
            syncSize();
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.uniform2f(uRes, canvas.width, canvas.height);
            gl.uniform1f(uTime, seconds);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          };

          renderGl(1.8);

          const ro =
            typeof ResizeObserver !== "undefined"
              ? new ResizeObserver(() => {
                  if (reduced) renderGl(1.8);
                })
              : null;
          ro?.observe(canvas);

          if (reduced) {
            return () => {
              ro?.disconnect();
              gl.deleteProgram(program);
              gl.deleteShader(vs);
              gl.deleteShader(fs);
              gl.deleteBuffer(buf);
            };
          }

          let raf = 0;
          const t0 = performance.now();
          const loop = (now: number) => {
            renderGl(1.8 + (now - t0) * 0.001);
            raf = window.requestAnimationFrame(loop);
          };
          raf = window.requestAnimationFrame(loop);

          return () => {
            ro?.disconnect();
            window.cancelAnimationFrame(raf);
            gl.deleteProgram(program);
            gl.deleteShader(vs);
            gl.deleteShader(fs);
            gl.deleteBuffer(buf);
          };
        }
      }
    }

    // Smooth 2D multi-wave fallback when WebGL context is unavailable.
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const drawFallback = (ms: number) => {
      syncSize();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = ms * 0.00045;

      const base = ctx.createLinearGradient(0, 0, width, height);
      base.addColorStop(0, "#00061a");
      base.addColorStop(0.55, "#011847");
      base.addColorStop(1, "#043885");
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, width, height);

      const blobs = [
        { x: 0.28 + Math.sin(t * 0.9) * 0.14, y: 0.34 + Math.cos(t * 0.7) * 0.12, r: 0.58, c1: "rgba(37, 123, 232, 0.52)", c2: "rgba(14, 92, 196, 0)" },
        { x: 0.74 + Math.cos(t * 0.8) * 0.16, y: 0.62 + Math.sin(t * 1.1) * 0.14, r: 0.64, c1: "rgba(14, 92, 196, 0.6)", c2: "rgba(4, 56, 133, 0)" },
        { x: 0.52 + Math.sin(t * 1.2 + 1.4) * 0.18, y: 0.22 + Math.cos(t * 0.6) * 0.1, r: 0.48, c1: "rgba(1, 24, 71, 0.72)", c2: "rgba(0, 6, 26, 0)" },
        { x: 0.18 + Math.cos(t * 0.7 + 2.1) * 0.12, y: 0.78 + Math.sin(t * 0.85) * 0.1, r: 0.52, c1: "rgba(37, 123, 232, 0.4)", c2: "rgba(1, 24, 71, 0)" },
      ];

      for (const b of blobs) {
        const cx = b.x * width;
        const cy = b.y * height;
        const rad = Math.max(width, height) * b.r;
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        grad.addColorStop(0, b.c1);
        grad.addColorStop(1, b.c2);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }
    };

    drawFallback(1800);
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (reduced) drawFallback(1800);
          })
        : null;
    ro?.observe(canvas);

    if (reduced) {
      return () => ro?.disconnect();
    }

    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      drawFallback(1800 + (now - t0));
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);

    return () => {
      ro?.disconnect();
      window.cancelAnimationFrame(raf);
    };
  }, []);

  return <canvas ref={canvasRef} className="lb-silk-canvas" aria-hidden="true" data-slot="liquid-blue" />;
}

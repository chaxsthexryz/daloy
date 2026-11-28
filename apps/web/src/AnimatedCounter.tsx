import "./rare-ui.css";
import { useLayoutEffect, useRef, type ReactNode } from "react";

const FACES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const EVERY_THREE = /\B(?=(\d{3})+(?!\d))/g;

type Cell =
  | { kind: "digit"; key: string; digit: number }
  | { kind: "mark"; key: string; char: string };

function formatNumber(value: number, decimals: number, separator: string): { negative: boolean; text: string } {
  const safe = Number.isFinite(value) ? value : 0;
  const negative = safe < 0;
  const fixed = Math.abs(safe).toFixed(Math.max(0, Math.min(6, Math.trunc(decimals))));
  const [wholeRaw = "0", frac] = fixed.split(".");
  const whole = separator ? wholeRaw.replace(EVERY_THREE, separator) : wholeRaw;
  return { negative, text: frac ? `${whole}.${frac}` : whole };
}

function toCells(text: string): Cell[] {
  const totalDigits = [...text].filter((c) => c >= "0" && c <= "9").length;
  let digitPos = 0;
  let markPos = 0;
  return [...text].map((char) => {
    if (char >= "0" && char <= "9") {
      const key = `d-${totalDigits - digitPos++}`;
      return { kind: "digit", key, digit: Number(char) };
    }
    return { kind: "mark", key: `m-${markPos++}-${char}`, char };
  });
}

function DigitWheel({ digit, animateMount }: { digit: number; animateMount: boolean }) {
  const stackRef = useRef<HTMLSpanElement>(null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const el = stackRef.current;
    if (!el || typeof el.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (!mounted.current) {
      mounted.current = true;
      if (animateMount && digit > 0) {
        el.animate(
          [{ transform: "translateY(0%)" }, { transform: `translateY(${-digit * 10}%)` }],
          { duration: 540, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" },
        );
      }
    }
  }, [digit, animateMount]);

  return (
    <span className="rare-counter-digit" aria-hidden="true">
      <span className="rare-counter-sizer" data-face="8" />
      <span
        ref={stackRef}
        className="rare-counter-stack"
        style={{ transform: `translateY(${-digit * 10}%)` }}
      >
        {FACES.map((face) => (
          <span key={face} className="rare-counter-face" data-face={face} />
        ))}
      </span>
    </span>
  );
}

export type AnimatedCounterProps = {
  value: number;
  decimals?: number;
  separator?: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
  className?: string;
  animateOnMount?: boolean;
};

/**
 * RareUI-inspired odometer digit-wheel counter.
 * Visual 0-9 faces are rendered via CSS data-face pseudo-elements so DOM textContent stays strictly equal to the value.
 */
export function AnimatedCounter({
  value,
  decimals = 0,
  separator = ",",
  prefix,
  suffix,
  className,
  animateOnMount = true,
}: AnimatedCounterProps) {
  const { negative, text } = formatNumber(value, decimals, separator);
  const cells = toCells(text);
  const prefixStr = typeof prefix === "string" ? prefix : null;
  const suffixStr = typeof suffix === "string" ? suffix : null;

  return (
    <span data-slot="animated-counter" className={className ? `rare-counter ${className}` : "rare-counter"}>
      <span className="rare-counter-sr">
        {prefix}
        {negative ? "-" : ""}
        {text}
        {suffix}
      </span>
      <span className="rare-counter-wheels" aria-hidden="true">
        {prefix != null && (
          <span className={prefixStr ? "rare-counter-fix rare-counter-attr" : "rare-counter-fix"} data-char={prefixStr ?? undefined}>
            {prefixStr ? null : prefix}
          </span>
        )}
        {negative && <span className="rare-counter-fix rare-counter-attr" data-char="-" />}
        {cells.map((cell) =>
          cell.kind === "digit" ? (
            <DigitWheel key={cell.key} digit={cell.digit} animateMount={animateOnMount} />
          ) : (
            <span key={cell.key} className="rare-counter-mark rare-counter-attr" data-char={cell.char} />
          ),
        )}
        {suffix != null && (
          <span className={suffixStr ? "rare-counter-fix rare-counter-attr" : "rare-counter-fix"} data-char={suffixStr ?? undefined}>
            {suffixStr ? null : suffix}
          </span>
        )}
      </span>
    </span>
  );
}

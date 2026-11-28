import "./rare-ui.css";
import type { CSSProperties } from "react";
import type { Theme } from "./lib/theme";
import { useLanguage } from "./Language";

type Palette = {
  sidebar: string;
  panel: string;
  border: string;
  strong: string;
  muted: string;
  tile: string;
};

const LIGHT_PALETTE: Palette = {
  sidebar: "#FAFAFC",
  panel: "#FFFFFF",
  border: "rgba(15, 19, 26, 0.09)",
  strong: "#BFC4D0",
  muted: "#E8EBF1",
  tile: "#F2F4F8",
};

const DARK_PALETTE: Palette = {
  sidebar: "#181A20",
  panel: "#111216",
  border: "rgba(255, 255, 255, 0.10)",
  strong: "#525562",
  muted: "#2A2D36",
  tile: "#21242C",
};

const OPTIONS: { value: Theme; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function PreviewWindow({ palette }: { palette: Palette }) {
  const vars = {
    "--ts-sidebar": palette.sidebar,
    "--ts-panel": palette.panel,
    "--ts-border": palette.border,
    "--ts-strong": palette.strong,
    "--ts-muted": palette.muted,
    "--ts-tile": palette.tile,
  } as CSSProperties;

  return (
    <span className="rare-theme-window" style={vars} aria-hidden="true">
      <span className="rare-theme-side">
        <span className="rare-theme-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="rare-theme-nav-pill is-active">
          <span className="rare-theme-bar is-strong" style={{ width: "10cqw" }} />
        </span>
        <span className="rare-theme-nav-pill">
          <span className="rare-theme-bar" style={{ width: "13cqw" }} />
        </span>
        <span className="rare-theme-nav-pill">
          <span className="rare-theme-bar" style={{ width: "8cqw" }} />
        </span>
      </span>
      <span className="rare-theme-pane">
        <span className="rare-theme-bar is-strong" style={{ width: "13cqw" }} />
        <span className="rare-theme-bar" style={{ width: "22cqw" }} />
        <span className="rare-theme-tiles">
          <span className="rare-theme-tile" />
          <span className="rare-theme-tile" />
          <span className="rare-theme-tile" />
        </span>
        <span className="rare-theme-block" />
      </span>
    </span>
  );
}

/** RareUI visual Theme Selector with accessible native radios for Screen Readers & Playwright getByLabel. */
export function ThemeSelector({ value, onChange }: { value: Theme; onChange: (next: Theme) => void }) {
  const { t } = useLanguage();

  return (
    <fieldset className="rare-theme-fieldset" data-slot="theme-selector">
      <legend className="rare-theme-legend">{t("Theme")}</legend>
      <div className="rare-theme-grid">
        {OPTIONS.map((opt) => {
          const active = value === opt.value;
          return (
            <label key={opt.value} className="rare-theme-option" data-state={active ? "checked" : "unchecked"}>
              <input
                type="radio"
                className="rare-theme-radio"
                name="theme"
                value={opt.value}
                checked={active}
                onChange={() => onChange(opt.value)}
              />
              <span className="rare-theme-card">
                {opt.value === "dark" ? (
                  <PreviewWindow palette={DARK_PALETTE} />
                ) : opt.value === "light" ? (
                  <PreviewWindow palette={LIGHT_PALETTE} />
                ) : (
                  <>
                    <PreviewWindow palette={LIGHT_PALETTE} />
                    <span className="rare-theme-half" aria-hidden="true">
                      <PreviewWindow palette={DARK_PALETTE} />
                    </span>
                  </>
                )}
              </span>
              <span className="rare-theme-label">{t(opt.label)}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

import "./motion.css";
import "./auth.css";
import type { ReactNode } from "react";
import { WireTorusCanvas } from "./WireTorusCanvas";

const HEADLINE = "Automate the routine work of your office.";

/** The official kymavo mark with kymavo Cloud wordmark. */
export function Brand({ dark = false }: { dark?: boolean }) {
  return (
    <span className={`au-brand${dark ? "" : " light"}`}>
      <svg className="au-mark" role="img" aria-label="kymavo Cloud">
        <use href="/navigation.svg#mark" />
      </svg>
      <span aria-hidden="true">kymavo Cloud</span>
    </span>
  );
}

const Icon = ({ kind }: { kind: "ok" | "info" | "error" }) => (
  <svg className="au-icon" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="6.25" />
    {kind === "error" ? <path d="M8 4.75v3.5M8 10.75v.01" /> : <path d="m5.25 8.25 1.9 1.9 3.6-3.9" />}
  </svg>
);

/** A message under the title or a field. Errors are announced at once (alert), the rest politely (status). */
export function AuthNote({ kind, children, id }: { kind: "ok" | "info" | "error"; children: ReactNode; id?: string }) {
  return (
    <p id={id} className={`au-note ${kind}`} role={kind === "error" ? "alert" : "status"}>
      <Icon kind={kind} />
      <span>{children}</span>
    </p>
  );
}

/**
 * 50/50 Split signed-out console page:
 * Left 50%: Clean sign-in / account form with Google OAuth.
 * Right 50%: Pure black canvas featuring an animated 3D blue wireframe torus and center-left headline.
 */
export function AuthLayout({ title, notice, children }: { title: string; points?: boolean; notice?: ReactNode; children: ReactNode }) {
  return (
    <div className="au">
      <main className="au-main">
        <header className="au-topbar">
          <Brand dark={false} />
        </header>
        <div className="au-center">
          <div className="au-form motion-page">
            {notice}
            <h1 className="au-title">{title}</h1>
            {children}
          </div>
        </div>
      </main>

      <div className="au-side-wrap">
        <aside className="au-side" aria-label="kymavo Cloud overview">
          <WireTorusCanvas />
          <div className="au-side-scrim" aria-hidden="true" />
          <div className="au-side-inner">
            <div className="au-side-card">
              <p className="au-headline">{HEADLINE}</p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

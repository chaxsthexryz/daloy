import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "./api";
import { AuthLayout, AuthNote } from "./AuthLayout";
import { checkNewPassword } from "./lib/password";
import type { User } from "./Team";

type Problem = { field: "email" | "password"; message: string };

const GOOGLE_ERRORS: Record<string, string> = {
  google_not_configured: "Google sign-in is not configured on this server yet. Use email below or set GOOGLE_OAUTH_CLIENT_ID.",
  google_cancelled: "Google sign-in was cancelled. You can try again or sign in with email.",
  google_expired: "Your Google sign-in session expired. Please try again.",
  google_no_workspace: "This account is no longer a member of a workspace.",
  google_admin_blocked: "Sign in with email and password for this account.",
  google_failed: "Google sign-in could not complete. Please try again or sign in with email.",
};

function readAuthError(): string | null {
  const q = location.hash.split("?")[1] ?? "";
  const code = new URLSearchParams(q).get("auth_error");
  return code ? (GOOGLE_ERRORS[code] ?? GOOGLE_ERRORS.google_failed!) : null;
}

const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path fill="#4285F4" d="M17.64 9.2c0-.63-.06-1.25-.16-1.84H9v3.49h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.63Z" />
    <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.83.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18Z" />
    <path fill="#FBBC05" d="M3.96 10.71a5.4 5.4 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33Z" />
    <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58A8.97 8.97 0 0 0 9 0 9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58Z" />
  </svg>
);

/**
 * The signed-out console (Doop rows E1 and E2): sign in (email or Google), or create an account with a first workspace.
 * `approval` is set when the person arrived through #/answer/<token>; App.tsx then sends them on to the approval page.
 */
export function SignIn({
  onDone,
  approval,
  initialMode = "login",
}: {
  onDone: (u: User, context?: { registered: boolean }) => void;
  approval?: boolean;
  initialMode?: "login" | "register";
}) {
  const [mode, setMode] = useState<"login" | "register">(initialMode);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [googleNotice, setGoogleNotice] = useState<string | null>(() => readAuthError());
  const [googleEnabled, setGoogleEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setProblem(null);
  }, [initialMode]);

  useEffect(() => {
    let active = true;
    api<{ google: boolean }>("GET", "/auth/providers").then(
      (res) => { if (active) setGoogleEnabled(Boolean(res?.google)); },
      () => { if (active) setGoogleEnabled(false); },
    );
    return () => { active = false; };
  }, []);

  const register = mode === "register";
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    // The API refuses a short password too; checking first puts the reason beside the field without a request.
    if (register && checkNewPassword(password) === "too-short") return setProblem({ field: "password", message: "Password must be at least 12 characters." });
    setProblem(null);
    setGoogleNotice(null);
    setBusy(true);
    try {
      onDone(await api<User>("POST", `/auth/${mode}`, { email, password }), { registered: register });
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      setBusy(false);
      if (!register && status === 401) setProblem({ field: "password", message: "Wrong email or password." });
      else setProblem({ field: register && status === 409 ? "email" : "password", message: (err as Error).message });
    }
  };

  const continueGoogle = () => {
    setProblem(null);
    if (googleEnabled === false) {
      setGoogleNotice(GOOGLE_ERRORS.google_not_configured!);
      return;
    }
    setBusy(true);
    location.assign("/auth/google/start");
  };

  const flip = () => (setMode(register ? "login" : "register"), setProblem(null), setGoogleNotice(null));
  const forgot = <a className="au-link" href="#/forgot-password">Forgot your password?</a>;
  const notice = approval ? (
    <AuthNote kind="info">An approval is waiting for you. Sign in with the email it was sent to, and kymavo takes you straight to it.</AuthNote>
  ) : googleNotice ? (
    <AuthNote kind="info">{googleNotice}</AuthNote>
  ) : undefined;

  return (
    <AuthLayout title={register ? "Create an account" : "Sign in"} points notice={notice}>
      <form onSubmit={submit} className="au-fields">
        <div className="au-field">
          <div className="au-label-row"><label htmlFor="email">Email</label></div>
          <input id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com" required aria-invalid={problem?.field === "email"} aria-describedby={problem ? "sign-in-error" : undefined} />
        </div>
        <div className="au-field">
          <div className="au-label-row">
            <label htmlFor="password">Password {register && <span>(at least 12 characters)</span>}</label>
          </div>
          <input id="password" name="password" type="password" autoComplete={register ? "new-password" : "current-password"} placeholder="Password" required aria-invalid={problem?.field === "password"} aria-describedby={problem ? "sign-in-error" : undefined} />
          {!register && <p className="au-forgot">{forgot}</p>}
          {problem && <AuthNote kind="error" id="sign-in-error">{problem.message}</AuthNote>}
        </div>
        <button className="au-button" disabled={busy}>{register ? "Create account" : "Sign in"}</button>
      </form>
      <div className="au-divider" aria-hidden="true"><span>or</span></div>
      <button type="button" className="au-google-btn" disabled={busy} onClick={continueGoogle}>
        <GoogleMark />
        <span>Continue with Google</span>
      </button>
      <p className="au-aside">
        {register ? "Already use kymavo?" : "New to kymavo?"}
        <button type="button" className="au-link" onClick={flip}>{register ? "I have an account" : "Create an account"}</button>
      </p>
    </AuthLayout>
  );
}

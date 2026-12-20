import { useState } from "react";
import { T, SIZE } from "../constants/theme";
import { sendCode, verifyCode, signInWithPasskey, passkeysSupported } from "./session";

// ─── Pieces for the account screens (My animals, Account, plaques) ─
// Inline styles from theme.js tokens, like the rest of the app.

export const panel = { background: T.card, borderRadius: SIZE.radiusLg, padding: 16 };
export const labelStyle = { display: "block", fontSize: 13, fontWeight: 700, color: T.muted, textTransform: "uppercase", letterSpacing: "0.08em", margin: "0 0 8px" };
export const inputStyle = { width: "100%", boxSizing: "border-box", minHeight: 48, padding: "0 14px", fontSize: 16, fontFamily: "inherit", color: T.text, background: T.field, border: `1px solid ${T.fieldBorder}`, borderRadius: SIZE.radius };

export const PrimaryButton = ({ children, busy, style, ...rest }) => (
  <button type="button" disabled={busy} {...rest}
    style={{ width: "100%", background: T.accent, color: T.onAccent, border: "none", borderRadius: SIZE.radius, minHeight: 48, padding: "0 18px", fontSize: 15, fontWeight: 700, cursor: busy ? "default" : "pointer", opacity: busy ? 0.7 : 1, fontFamily: "inherit", ...style }}>
    {children}
  </button>
);

export const SecondaryButton = ({ children, style, ...rest }) => (
  <button type="button" {...rest}
    style={{ width: "100%", background: T.cardHi, color: T.text, border: `1px solid ${T.line}`, borderRadius: SIZE.radius, minHeight: 48, padding: "0 18px", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", ...style }}>
    {children}
  </button>
);

export const TextButton = ({ children, style, ...rest }) => (
  <button type="button" {...rest}
    style={{ background: "none", border: "none", color: T.accentText, fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", minHeight: 44, padding: "0 4px", ...style }}>
    {children}
  </button>
);

export const ErrorLine = ({ children }) => children
  ? <div role="alert" style={{ fontSize: 14, color: T.no, background: T.noBg, borderRadius: SIZE.radius, padding: "10px 14px", margin: "0 0 14px" }}>{children}</div>
  : null;

export const Message = ({ title, children, testId, onRetry }) => (
  <div data-testid={testId} style={panel}>
    <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>{title}</div>
    <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6 }}>{children}</div>
    {onRetry && <SecondaryButton onClick={onRetry} style={{ marginTop: 14 }}>Try again</SecondaryButton>}
  </div>
);

// Sign in or create an account: email → 6-digit code. New emails get a new
// account; an email that already has one signs in to it, so nobody ends up
// with two. A passkey skips the email for anyone who has added one.
export const SignInPanel = ({ title = "Sign in to All Things Reptile", intro }) => {
  const [step, setStep] = useState("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const send = async () => {
    setBusy(true); setError("");
    const r = await sendCode(email);
    setBusy(false);
    if (r.ok) { setEmail(r.email); setStep("code"); } else setError(r.error);
  };
  const verify = async () => {
    setBusy(true); setError("");
    const r = await verifyCode(email, code);
    setBusy(false);
    if (!r.ok) setError(r.error);
  };
  const passkey = async () => {
    setBusy(true); setError("");
    const r = await signInWithPasskey();
    setBusy(false);
    if (!r.ok) setError(r.error);
  };

  return (
    <div data-testid="sign-in" style={panel}>
      <div style={{ fontSize: 17, fontWeight: 700, color: T.text, marginBottom: 6 }}>{title}</div>
      {step === "email" ? (
        <form onSubmit={(e) => { e.preventDefault(); send(); }} noValidate>
          <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 14 }}>
            {intro || "Enter your email and we'll send you a code. No password needed. New here? This creates your free account."}
          </div>
          <label htmlFor="signin-email" style={labelStyle}>Email</label>
          <input id="signin-email" type="email" autoComplete="email webauthn" inputMode="email" value={email} maxLength={254}
            onChange={(e) => setEmail(e.target.value)} style={{ ...inputStyle, marginBottom: 14 }} />
          <ErrorLine>{error}</ErrorLine>
          <PrimaryButton type="submit" busy={busy}>{busy ? "Sending…" : "Email me a code"}</PrimaryButton>
          {passkeysSupported() && <SecondaryButton onClick={passkey} style={{ marginTop: 10 }}>Use a passkey</SecondaryButton>}
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); verify(); }} noValidate>
          <div style={{ fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 14 }}>
            We've emailed a code to <span style={{ color: T.text, fontWeight: 700, overflowWrap: "anywhere" }}>{email}</span>. Enter it here. It can take a minute to arrive; check your junk folder too.
          </div>
          <label htmlFor="signin-code" style={labelStyle}>Code</label>
          <input id="signin-code" type="text" autoComplete="one-time-code" inputMode="numeric" value={code} maxLength={12}
            onChange={(e) => setCode(e.target.value)} style={{ ...inputStyle, marginBottom: 14, letterSpacing: "0.2em" }} />
          <ErrorLine>{error}</ErrorLine>
          <PrimaryButton type="submit" busy={busy}>{busy ? "Checking…" : "Sign in"}</PrimaryButton>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, flexWrap: "wrap" }}>
            <TextButton onClick={() => { setStep("email"); setCode(""); setError(""); }}>Use a different email</TextButton>
            <TextButton onClick={send}>Send a new code</TextButton>
          </div>
        </form>
      )}
    </div>
  );
};

import { useState } from "react";
import { T, SIZE } from "../constants/theme";
import { addPasskey, passkeysSupported, signOut } from "../account/session";
import { useKeeper, updateAccount, deleteAccount } from "../account/keeper";
import { SignInPanel, Message, PrimaryButton, SecondaryButton, ErrorLine, panel, labelStyle, inputStyle } from "../account/AccountUi";

// ─── Account (/profile/account) ───────────────────────────────────
// The keeper's ATR login: their email, a passkey for quick sign-in, the
// news opt-in (unticked unless they tick it), sign out, and deleting the
// account with everything in it.

const Section = ({ title, children, testId }) => (
  <div data-testid={testId} style={{ ...panel, marginBottom: 12 }}>
    <div style={{ fontSize: 16, fontWeight: 700, color: T.text, marginBottom: 8 }}>{title}</div>
    {children}
  </div>
);
const note = { fontSize: 14, color: T.muted, lineHeight: 1.6, marginBottom: 12 };

const AccountScreen = () => {
  const keeper = useKeeper();
  const [msg, setMsg] = useState({ passkey: "", news: "", del: "" });
  const [busy, setBusy] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typed, setTyped] = useState("");
  const pad = { flex: 1, padding: `0 ${SIZE.pad}px 20px` };

  if (keeper.session.status === "off") return <div style={pad}><Message title="Coming soon">ATR accounts aren't switched on yet.</Message></div>;
  if (keeper.session.status === "unknown") return <div style={{ ...pad, fontSize: 14, color: T.muted }}>Loading…</div>;
  if (keeper.session.status === "out") return <div style={pad}><SignInPanel /></div>;
  if (keeper.status === "error") return <div style={pad}><Message title="Couldn't load your account" onRetry={keeper.reload}>{keeper.error}</Message></div>;
  if (keeper.status !== "ok") return <div style={{ ...pad, fontSize: 14, color: T.muted }}>Loading…</div>;

  const passkey = async () => {
    setBusy("passkey");
    const r = await addPasskey();
    setBusy("");
    setMsg(m => ({ ...m, passkey: r.ok ? "Passkey added. Next time, tap “Use a passkey” to sign in." : r.error }));
  };
  const news = async (on) => {
    setBusy("news");
    const r = await updateAccount({ marketingConsent: on });
    setBusy("");
    setMsg(m => ({ ...m, news: r.ok ? "" : r.error }));
  };
  const remove = async () => {
    setBusy("del");
    const r = await deleteAccount();
    if (r.ok) { await signOut(); return; }
    setBusy("");
    setMsg(m => ({ ...m, del: r.error }));
  };

  return (
    <div data-testid="account" style={pad}>
      <Section title="Signed in">
        <div style={{ fontSize: 15, color: T.text, overflowWrap: "anywhere", marginBottom: 12 }}>{keeper.account.email}</div>
        <SecondaryButton onClick={signOut}>Sign out</SecondaryButton>
      </Section>

      {passkeysSupported() && (
        <Section title="Passkey" testId="passkey">
          <div style={note}>Sign in with Face ID, Touch ID or your phone's screen lock instead of an email code. Add one on each device you use.</div>
          {msg.passkey && <div role="status" style={{ ...note, color: T.text }}>{msg.passkey}</div>}
          <PrimaryButton busy={busy === "passkey"} onClick={passkey}>Add a passkey</PrimaryButton>
        </Section>
      )}

      <Section title="News and offers" testId="news">
        <label style={{ display: "flex", alignItems: "flex-start", gap: 12, cursor: "pointer" }}>
          <input type="checkbox" checked={keeper.account.marketingConsent} disabled={busy === "news"} onChange={(e) => news(e.target.checked)}
            style={{ accentColor: T.accent, width: 20, height: 20, margin: "2px 0 0", flexShrink: 0 }} />
          <span style={{ fontSize: 14, color: T.body, lineHeight: 1.55 }}>Send me news and offers from All Things Reptile. Optional; unsubscribe any time.</span>
        </label>
        <ErrorLine>{msg.news}</ErrorLine>
      </Section>

      <Section title="Delete account" testId="delete-account">
        {!confirmDelete ? (
          <>
            <div style={note}>Deletes your login and your animals. Your plaques can then be registered again with their claim codes.</div>
            <SecondaryButton onClick={() => setConfirmDelete(true)}>Delete my account</SecondaryButton>
          </>
        ) : (
          <>
            <label htmlFor="delete-confirm" style={labelStyle}>Type DELETE to confirm</label>
            <input id="delete-confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" style={{ ...inputStyle, marginBottom: 12 }} />
            <ErrorLine>{msg.del}</ErrorLine>
            <PrimaryButton busy={busy === "del"} disabled={typed.trim() !== "DELETE" || busy === "del"} onClick={remove}>Delete everything</PrimaryButton>
            <SecondaryButton onClick={() => { setConfirmDelete(false); setTyped(""); }} style={{ marginTop: 8 }}>Keep my account</SecondaryButton>
          </>
        )}
      </Section>
    </div>
  );
};

export default AccountScreen;

import React, { useState } from "react";
import { api, setToken } from "./api.js";
import { errorText } from "./i18n.js";

export default function Login({ t, lang, setLang, onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const data = await api("/auth/login/", { method: "POST", body: { username, password } });
      setToken(data.token);
      onLogin(data.user);
    } catch (err) { setError(errorText(t, err)); }
    finally { setBusy(false); }
  }

  return (
    <div className="login-wrap">
      <div className="card login">
        <h1>{t("appName")}</h1>
        <form onSubmit={submit}>
          <input className="input" autoFocus autoComplete="username" placeholder={t("username")} aria-label={t("username")}
            value={username} onChange={(e) => setUsername(e.target.value)} required />
          <input className="input" type="password" autoComplete="current-password" placeholder={t("password")} aria-label={t("password")}
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <div className="error" role="alert">{error}</div>}
          <button className="btn" disabled={busy}>{t("signIn")}</button>
        </form>
        <div className="muted" style={{ textAlign: "center" }}>{t("loginHint")}</div>
        <button type="button" className="btn ghost" onClick={() => setLang(lang === "fr" ? "ru" : "fr")}>{t("language")}</button>
      </div>
    </div>
  );
}

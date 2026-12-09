import React, { useEffect, useRef, useState } from "react";
import { Avatar, Icon } from "./ui.jsx";

function Tab({ icon, label, count, pressed, onClick, className = "" }) {
  return (
    <button type="button" className={`tab ${className}`} aria-pressed={pressed} onClick={onClick} title={label}>
      <Icon name={icon} />
      <span>{label}</span>
      {count > 0 && <span className="count">{count > 99 ? "99+" : count}</span>}
    </button>
  );
}

export default function Rail({
  t, me, theme, filter, unreadTotal,
  onFilter, onNewChat, onNewGroup, onMyProfile, onAdmin, onLogout,
  onToggleTheme, onChangeActivity, onToggleLang, onSoon,
}) {
  const [menu, setMenu] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const click = (e) => { if (!e.target.closest(".rail-menu-wrap")) setMenu(false); };
    const key = (e) => { if (e.key === "Escape") setMenu(false); };
    document.addEventListener("click", click);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("click", click); document.removeEventListener("keydown", key); };
  }, []);

  return (
    <nav className="rail" aria-label={t("menu")} ref={ref}>
      <div className="rail-group">
        <Tab icon="chat" label={t("all")} count={unreadTotal} pressed={filter === "all"} onClick={() => onFilter("all")} />
        <Tab icon="unread" label={t("unread")} pressed={filter === "unread"} onClick={() => onFilter("unread")} />
        <Tab icon="users" label={t("groups")} pressed={filter === "groups"} onClick={() => onFilter("groups")} />
      </div>
      <hr />
      <Tab icon="user" label={t("contacts")} pressed={false} onClick={onNewChat} />
      <Tab icon="phone" label={t("calls")} pressed={false} onClick={() => onSoon(t("calls"))} />
      <span className="spacer" />
      <div className="rail-menu-wrap">
        <Tab icon="settings" label={t("settings")} pressed={menu} onClick={() => setMenu((v) => !v)} />
        {menu && (
          <div className="menu" role="menu">
            <button className="me" onClick={() => { setMenu(false); onMyProfile(); }}>
              <Avatar user={me} size={40} online={me.status === "active"} />
              <span className="grow"><b className="ellipsis">{me.display_name}</b><span className="muted">@{me.username}</span></span>
              <Icon name="edit" />
            </button>
            <button role="switch" aria-checked={!!me.show_activity} onClick={() => onChangeActivity(!me.show_activity)}>
              <Icon name={me.show_activity ? "eye" : "eyeOff"} />
              <span className="grow">{t("showActivity")}</span>
              <span className={`switch${me.show_activity ? " on" : ""}`} aria-hidden="true" />
            </button>
            <button onClick={() => { setMenu(false); onNewGroup(); }}><Icon name="users" />{t("newGroup")}</button>
            {me.is_staff && <button onClick={() => { setMenu(false); onAdmin(); }}><Icon name="shield" />{t("admin")}</button>}
            <button onClick={onToggleTheme}><Icon name={theme === "dark" ? "sun" : "moon"} />{theme === "dark" ? t("lightMode") : t("darkMode")}</button>
            <button onClick={onToggleLang}><Icon name="globe" />{t("language")}</button>
            <button onClick={onLogout}><Icon name="logout" />{t("logout")}</button>
          </div>
        )}
      </div>
    </nav>
  );
}

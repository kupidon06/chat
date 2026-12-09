import React, { useState } from "react";
import { Avatar, Icon, IconButton, formatTime } from "./ui.jsx";

const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function preview(m, me, t) {
  if (!m) return "";
  if (m.deleted) return t("deletedMessage");
  const body = m.file ? m.file.name : m.text;
  return (m.sender === me.id ? "↪ " : "") + body;
}

export default function Sidebar({ t, lang, me, friends, activeId, unread, inCallWith, onSelect, menu }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const q = fold(query.trim());
  const rows = friends.filter((f) =>
    (filter === "all" || (filter === "active" ? f.status === "active" : unread[f.id])) &&
    (!q || fold(f.display_name).includes(q) || fold(f.username).includes(q)));

  return (
    <aside className="card sidebar" aria-label="Conversations">
      <div className="side-top">
        {menu}
        <label className="search"><Icon name="search" />
          <input type="search" placeholder={t("search")} aria-label={t("search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <div className="filters" role="group">
        {[["all", t("all")], ["active", t("activeOnly")], ["unread", t("unread")]].map(([key, label]) => (
          <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>
      <ul className="list">
        {rows.map((f) => {
          const state = inCallWith === f.id ? t("inConnection") : f.blocked ? t("blocked") : f.busy ? t("busy") : null;
          return (
            <li key={f.id}>
              <button className="chat" aria-current={f.id === activeId ? "true" : undefined} onClick={() => onSelect(f.id)}>
                <Avatar user={f} online={f.status === "active"} />
                <span className="grow">
                  <b className="ellipsis">{f.display_name}</b>
                  <span className="ellipsis muted">
                    {state && <span className="tag">{state}{f.last_message ? " · " : ""}</span>}
                    {f.status === "inactive" && !f.last_message ? t("inactive") : preview(f.last_message, me, t)}
                  </span>
                </span>
                <span className="meta">
                  <span>{f.last_message ? formatTime(f.last_message.created_at, lang) : ""}</span>
                  {unread[f.id] > 0 && <span className="badge">{unread[f.id]}</span>}
                </span>
              </button>
            </li>
          );
        })}
        {!rows.length && <li className="empty">{friends.length ? t("noResult") : t("noFriends")}</li>}
      </ul>
    </aside>
  );
}

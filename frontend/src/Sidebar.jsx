import React, { useMemo } from "react";
import { Avatar, Icon, formatTime } from "./ui.jsx";
import { chatName, chatPreview, isGroup, keyOf } from "./chat.js";

const fold = (s) => (s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export default function Sidebar({ t, lang, me, chats, activeKey, unread, typing, filter, query, onQuery, onSelect, onNewChat }) {
  const q = fold(query.trim());

  const rows = useMemo(() => chats.filter((c) => {
    if (filter === "unread" && !unread[keyOf(c)]) return false;
    if (filter === "groups" && !isGroup(c)) return false;
    if (!q) return true;
    const hay = `${chatName(c)} ${chatPreview(c, me, t)}`;
    return fold(hay).includes(q);
  }), [chats, filter, q, unread, me, t]);

  return (
    <aside className="sidebar" aria-label={t("conversations")}>
      <div className="side-top">
        <h1>{t("conversations")}</h1>
        <button className="newchat" onClick={onNewChat} aria-label={t("newChat")} title={t("newChat")}>
          <Icon name="plus" />
        </button>
      </div>
      <label className="search">
        <Icon name="search" />
        <input type="search" placeholder={t("search")} aria-label={t("search")}
          value={query} onChange={(e) => onQuery(e.target.value)} />
      </label>
      <ul className="list">
        {rows.map((c) => {
          const key = keyOf(c);
          const m = c.last_message;
          const isTyping = Date.now() - (typing[key] || 0) < 3000;
          return (
            <li key={key}>
              <button className="chat" aria-current={key === activeKey ? "true" : undefined} onClick={() => onSelect(c)}>
                <Avatar user={c} online={c.kind !== "group" && c.status === "active"} />
                <span className="grow">
                  <b className="ellipsis">{chatName(c)}</b>
                  <span className={`ellipsis muted${isTyping ? " typing" : ""}`}>
                    {isTyping ? t("typing") : chatPreview(c, me, t)}
                  </span>
                </span>
                <span className="meta">
                  <span className="tm">
                    {m && m.sender === me.id && !isGroup(c) && <Icon name={m.read ? "checks" : "check"} />}
                    {m ? formatTime(m.created_at, lang) : ""}
                  </span>
                  {unread[key] > 0 && <span className="badge">{unread[key] > 99 ? "99+" : unread[key]}</span>}
                </span>
              </button>
            </li>
          );
        })}
        {!rows.length && (
          <li className="empty">{q ? t("noResult") : filter === "unread" ? t("noResult") : t("noChats")}</li>
        )}
      </ul>
    </aside>
  );
}

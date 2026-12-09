import React, { useState } from "react";
import { fileUrl } from "./api.js";
import { Avatar, Icon, IconButton } from "./ui.jsx";

const URL_RE = /https?:\/\/[^\s]+/g;

export default function Profile({ t, friend, messages, onClose, onRemove, onBlock, onUnblock }) {
  const [tab, setTab] = useState("media");
  const media = messages.filter((m) => !m.deleted && m.file?.kind === "image");
  const files = messages.filter((m) => !m.deleted && m.file && m.file.kind !== "image");
  const links = messages.flatMap((m) => m.text?.match(URL_RE) || []);
  const status = friend.blocked ? t("blocked") : friend.busy ? t("busy") : friend.status === "active" ? t("active") : t("inactive");

  return (
    <aside className="card info" aria-label={t("profile")}>
      <div className="info-top"><b className="grow">{t("profile")}</b><IconButton name="close" label={t("close")} onClick={onClose} /></div>
      <div className="profile">
        <div className="hero">
          <Avatar user={friend} size={104} online={friend.status === "active" && !friend.blocked} />
          <h2>{friend.display_name}</h2>
          <div className="muted">{status}</div>
        </div>
        <div className="field"><Icon name="at" /><div><div>@{friend.username}</div><div className="muted">{friend.is_friend ? t("friendLabel") : t("notFriend")}</div></div></div>
        <div className="field"><Icon name="info" /><div><div>{friend.bio || "—"}</div><div className="muted">{t("bio")}</div></div></div>
        <div className="tabs" role="group">
          {[["media", t("media")], ["files", t("files")], ["links", t("links")]].map(([k, l]) => (
            <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>))}
        </div>
        {tab === "media" && (media.length ? media.map((m) => <div className="shared" key={m.id}><img src={fileUrl(m.file.url)} alt={m.file.name} /></div>) : <p className="empty">{t("noMedia")}</p>)}
        {tab === "files" && (files.length ? files.map((m) => <div className="shared" key={m.id}>{m.file.name}</div>) : <p className="empty">{t("noFiles")}</p>)}
        {tab === "links" && (links.length ? links.map((l, i) => <div className="shared" key={i}><a href={l} target="_blank" rel="noreferrer noopener">{l}</a></div>) : <p className="empty">{t("noLinks")}</p>)}
        <div className="profile-actions">
          {friend.blocked_by_me
            ? <button className="btn ghost" onClick={() => onUnblock(friend)}>{t("unblock")}</button>
            : friend.blocked
              ? <span className="muted">{t("blockedByThem")}</span>
              : <button className="btn ghost" onClick={() => onBlock(friend)}>{t("block")}</button>}
          {friend.is_friend && <button className="btn danger" onClick={onRemove}>{t("removeFriend")}</button>}
        </div>
      </div>
    </aside>
  );
}

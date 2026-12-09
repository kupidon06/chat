import React, { useState } from "react";
import { fileUrl } from "./api.js";
import { Avatar, Icon, IconButton } from "./ui.jsx";
import { chatName, isGroup } from "./chat.js";

const URL_RE = /https?:\/\/[^\s]+/g;

export default function InfoPanel({
  t, me, chat, messages, onClose, onRemoveFriend, onBlock, onUnblock,
  onAddMember, onRemoveMember, onLeave, onRename,
}) {
  const [tab, setTab] = useState("media");
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(chatName(chat));
  const group = isGroup(chat);
  const members = group ? chat.members || [] : [];
  const isOwner = group && chat.owner === me.id;

  const media = messages.filter((m) => !m.deleted && m.file?.kind === "image");
  const files = messages.filter((m) => !m.deleted && m.file && m.file.kind !== "image");
  const links = messages.flatMap((m) => (!m.deleted ? m.text?.match(URL_RE) || [] : []));
  const status = group ? `${chat.member_count || members.length} ${t("members")}`
    : chat.blocked ? t("blocked") : chat.busy ? t("busy") : chat.status === "active" ? t("active") : t("inactive");

  const saveName = () => {
    if (name.trim() && name.trim() !== chat.name) onRename(name.trim());
    setEditing(false);
  };

  return (
    <aside className="info" aria-label={t("profile")}>
      <div className="info-top">
        <b className="grow">{group ? t("groupInfo") : t("profile")}</b>
        <IconButton name="close" label={t("close")} onClick={onClose} />
      </div>
      <div className="profile">
        <div className="hero">
          <Avatar user={chat} size={104} online={!group && chat.status === "active"} />
          {group && editing ? (
            <form onSubmit={(e) => { e.preventDefault(); saveName(); }} className="rename">
              <input autoFocus className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              <button className="btn small" type="submit">{t("save")}</button>
            </form>
          ) : (
            <h2>
              {chatName(chat)}
              {isOwner && group && <button className="icon tiny" onClick={() => setEditing(true)} aria-label={t("rename")} title={t("rename")}><Icon name="edit" /></button>}
            </h2>
          )}
          <div className="muted">{status}</div>
        </div>

        {group ? (
          <>
            <div className="actions">
              <button onClick={onAddMember}><Icon name="userPlus" />{t("addMembers")}</button>
              <button onClick={onLeave}>{t("leaveGroup")}</button>
              {isOwner && <button onClick={() => setEditing(true)}>{t("rename")}</button>}
            </div>
            <div className="section-title">{t("groupMembers")}</div>
            <div className="members">
              {members.map((u) => (
                <div className="urow" key={u.id}>
                  <Avatar user={u} size={38} online={u.status === "active"} />
                  <span className="grow uwho">
                    <b className="ellipsis">{u.display_name}</b>
                    <span className="muted">@{u.username}{u.id === chat.owner ? ` · ${t("owner")}` : ""}</span>
                  </span>
                  {isOwner && u.id !== me.id && (
                    <button className="btn danger small" onClick={() => onRemoveMember(u)}>{t("removeMember")}</button>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="actions">
              <button onClick={() => onBlock(chat)} disabled={chat.blocked_by_me}><Icon name="block" />{t("block")}</button>
              <button onClick={() => onUnblock(chat)} disabled={!chat.blocked_by_me}><Icon name="check" />{t("unblock")}</button>
              <button onClick={onRemoveFriend} disabled={!chat.is_friend}><Icon name="trash" />{t("removeFriend")}</button>
            </div>
            <div className="field"><Icon name="at" /><div><div>@{chat.username}</div><div className="muted">{t("usernameLabel")}</div></div></div>
            <div className="field"><Icon name="info" /><div><div>{chat.bio || "—"}</div><div className="muted">{t("bio")}</div></div></div>
            {chat.blocked && (
              <div className="field"><Icon name="block" /><div><div>{chat.blocked_by_me ? t("blockedNotice") : t("blockedByThem")}</div></div></div>
            )}
          </>
        )}

        <div className="tabs" role="group">
          {[["media", t("media")], ["files", t("files")], ["links", t("links")]].map(([k, l]) => (
            <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        {tab === "media" && (media.length
          ? media.map((m) => <div className="shared" key={m.id}><img src={fileUrl(m.file.url)} alt={m.file.name} loading="lazy" /></div>)
          : <p className="empty">{t("noMedia")}</p>)}
        {tab === "files" && (files.length
          ? files.map((m) => <div className="shared" key={m.id}>{m.file.name}</div>)
          : <p className="empty">{t("noFiles")}</p>)}
        {tab === "links" && (links.length
          ? links.map((l, i) => <div className="shared" key={i}><a href={l} target="_blank" rel="noreferrer noopener">{l}</a></div>)
          : <p className="empty">{t("noLinks")}</p>)}
      </div>
    </aside>
  );
}

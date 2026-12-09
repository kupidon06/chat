import React, { useEffect, useRef, useState } from "react";
import { api, avatarUrl } from "./api.js";
import { errorText } from "./i18n.js";
import { Avatar, Icon, IconButton } from "./ui.jsx";

function Modal({ title, onClose, t, children, wide }) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? " wide" : ""}`} role="dialog" aria-label={title}>
        <h3><span>{title}</span><IconButton name="close" label={t("close")} onClick={onClose} /></h3>
        <div className="body">{children}</div>
      </div>
    </div>
  );
}

/** Recherche d'utilisateurs : écrire ou ajouter en ami. */
export function NewChatModal({ t, onClose, onOpen, onAdded, onNewGroup, toast }) {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState([]);
  useEffect(() => {
    const id = setTimeout(() => api(`/users/?q=${encodeURIComponent(q)}`).then(setUsers).catch(() => {}), 200);
    return () => clearTimeout(id);
  }, [q]);

  async function add(u) {
    try {
      const friend = await api("/friends/", { method: "POST", body: { user_id: u.id } });
      setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, is_friend: true } : x)));
      onAdded(friend);
    } catch (e) { toast(errorText(t, e)); }
  }

  return (
    <Modal t={t} title={t("newChat")} onClose={onClose}>
      <button className="row-action" onClick={onNewGroup}>
        <span className="row-ico"><Icon name="users" /></span>
        <span className="grow"><b>{t("newGroup")}</b><span className="muted">{t("groupMembers")}</span></span>
      </button>
      <input className="input" autoFocus placeholder={t("searchUsers")} value={q} onChange={(e) => setQ(e.target.value)} />
      {users.map((u) => (
        <div className="urow" key={u.id}>
          <Avatar user={u} online={u.status === "active"} />
          <button className="grow uwho" onClick={() => onOpen?.(u)}>
            <b className="ellipsis">{u.display_name}</b>
            <span className="muted ellipsis">@{u.username}{u.blocked ? ` · ${t("blocked")}` : ""}</span>
          </button>
          <button className="btn ghost small" onClick={() => onOpen?.(u)}>{t("write")}</button>
          <button className="btn ghost small" disabled={u.is_friend} onClick={() => add(u)}>
            {u.is_friend ? t("added") : t("add")}
          </button>
        </div>
      ))}
      {!users.length && <p className="empty">{t("noResult")}</p>}
    </Modal>
  );
}

/** Création d'un groupe : nom + sélection des membres. */
export function CreateGroupModal({ t, onClose, onCreated, toast }) {
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [users, setUsers] = useState([]);
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => api(`/users/?q=${encodeURIComponent(q)}`).then(setUsers).catch(() => {}), 200);
    return () => clearTimeout(id);
  }, [q]);

  const toggle = (id) => setPicked((old) => {
    const next = new Set(old);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function create(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const group = await api("/groups/", { method: "POST", body: { name, member_ids: [...picked] } });
      onCreated(group); onClose();
    } catch (err) { toast(errorText(t, err)); }
    finally { setBusy(false); }
  }

  return (
    <Modal t={t} title={t("newGroup")} onClose={onClose}>
      <form className="form" onSubmit={create}>
        <input className="input" autoFocus required maxLength={80} placeholder={t("groupName")}
          value={name} onChange={(e) => setName(e.target.value)} />
        <div className="muted">{picked.size} {t("members")}</div>
        <input className="input" placeholder={t("searchUsers")} value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
        <div className="pick-list">
          {users.map((u) => (
            <button type="button" key={u.id} className={`urow pick${picked.has(u.id) ? " on" : ""}`}
              onClick={() => toggle(u.id)} aria-pressed={picked.has(u.id)}>
              <Avatar user={u} online={u.status === "active"} />
              <span className="grow uwho"><b className="ellipsis">{u.display_name}</b>
                <span className="muted ellipsis">@{u.username}</span></span>
              <span className="check">{picked.has(u.id) && <Icon name="check" />}</span>
            </button>
          ))}
          {!users.length && <p className="empty">{t("noResult")}</p>}
        </div>
        <button className="btn" disabled={busy || !name.trim()}>{t("createGroup")}</button>
      </form>
    </Modal>
  );
}

/** Ajout de membres à un groupe existant. */
export function AddMembersModal({ t, group, onClose, onUpdated, toast }) {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState([]);
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const existing = new Set((group.members || []).map((m) => m.id));

  useEffect(() => {
    const id = setTimeout(() => api(`/users/?q=${encodeURIComponent(q)}`).then(setUsers).catch(() => {}), 200);
    return () => clearTimeout(id);
  }, [q]);

  const candidates = users.filter((u) => !existing.has(u.id));
  const toggle = (id) => setPicked((old) => {
    const next = new Set(old);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function add(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const updated = await api(`/groups/${group.id}/members/`, { method: "POST", body: { member_ids: [...picked] } });
      onUpdated(updated); onClose();
    } catch (err) { toast(errorText(t, err)); }
    finally { setBusy(false); }
  }

  return (
    <Modal t={t} title={t("addMembers")} onClose={onClose}>
      <form className="form" onSubmit={add}>
        <input className="input" autoFocus placeholder={t("searchUsers")} value={q}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} />
        <div className="pick-list">
          {candidates.map((u) => (
            <button type="button" key={u.id} className={`urow pick${picked.has(u.id) ? " on" : ""}`}
              onClick={() => toggle(u.id)} aria-pressed={picked.has(u.id)}>
              <Avatar user={u} online={u.status === "active"} />
              <span className="grow uwho"><b className="ellipsis">{u.display_name}</b>
                <span className="muted ellipsis">@{u.username}</span></span>
              <span className="check">{picked.has(u.id) && <Icon name="check" />}</span>
            </button>
          ))}
          {!candidates.length && <p className="empty">{t("noResult")}</p>}
        </div>
        <button className="btn" disabled={busy || !picked.size}>{t("add")}</button>
      </form>
    </Modal>
  );
}

/** Édition de son propre profil : photo, nom affiché, bio. */
export function MyProfileModal({ t, me, onClose, onSaved, toast }) {
  const [firstName, setFirstName] = useState(me.first_name || "");
  const [bio, setBio] = useState(me.bio || "");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  useEffect(() => {
    if (!file) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      if (file) {
        const form = new FormData(); form.append("avatar", file);
        await api("/me/avatar/", { method: "POST", form });
      }
      const user = await api("/me/", { method: "PATCH", body: { first_name: firstName, bio } });
      onSaved(user); toast(t("saved")); onClose();
    } catch (err) { toast(errorText(t, err)); }
    finally { setBusy(false); }
  }

  async function removePhoto() {
    try {
      setFile(null);
      const user = await api("/me/avatar/", { method: "DELETE" });
      onSaved(user); toast(t("saved"));
    } catch (err) { toast(errorText(t, err)); }
  }

  return (
    <Modal t={t} title={t("myProfile")} onClose={onClose}>
      <form className="form profile-form" onSubmit={save}>
        <div className="avatar-edit">
          {file && preview
            ? <span className="avatar has-img" style={{ "--size": "96px" }}><img src={preview} alt="" /></span>
            : <Avatar user={me} size={96} online={me.status === "active"} />}
          <div className="grow">
            <div className="row-actions">
              <button type="button" className="btn ghost small" onClick={() => input.current.click()}>{t("changePhoto")}</button>
              {avatarUrl(me) && <button type="button" className="btn danger small" onClick={removePhoto}>{t("removePhoto")}</button>}
            </div>
            <div className="muted">@{me.username}</div>
          </div>
          <input type="file" accept="image/*" hidden ref={input} onChange={(e) => { const f = e.target.files[0]; if (f) setFile(f); e.target.value = ""; }} />
        </div>
        <label className="field-label">{t("fullName")}
          <input className="input" value={firstName} maxLength={150} placeholder={me.username} onChange={(e) => setFirstName(e.target.value)} />
        </label>
        <label className="field-label">{t("bio")}
          <textarea className="input bio-input" value={bio} maxLength={140} rows={3} placeholder={t("noBio")} onChange={(e) => setBio(e.target.value)} />
        </label>
        <button className="btn" disabled={busy}>{t("save")}</button>
      </form>
    </Modal>
  );
}

/** Panneau administrateur : enregistrement et activation des utilisateurs. */
export function AdminModal({ t, onClose, toast }) {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ username: "", first_name: "", password: "" });
  const load = () => api("/admin/users/").then(setUsers).catch((e) => toast(errorText(t, e)));
  useEffect(() => { load(); }, []);

  async function create(e) {
    e.preventDefault();
    try {
      await api("/admin/users/", { method: "POST", body: form });
      setForm({ username: "", first_name: "", password: "" });
      load();
    } catch (err) { toast(errorText(t, err)); }
  }
  async function toggle(u) {
    try { await api(`/admin/users/${u.id}/`, { method: "PATCH", body: { is_active: !u.is_active } }); load(); }
    catch (err) { toast(errorText(t, err)); }
  }

  return (
    <Modal t={t} title={t("admin")} onClose={onClose}>
      <form className="form" onSubmit={create}>
        <b>{t("newUser")}</b>
        <input className="input" required placeholder={t("username")} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
        <input className="input" placeholder={t("fullName")} value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
        <input className="input" required minLength={6} type="password" autoComplete="new-password" placeholder={t("password")} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <button className="btn">{t("create")}</button>
      </form>
      <b>{t("users")}</b>
      {users.map((u) => (
        <div className="urow" key={u.id}>
          <Avatar user={{ ...u, display_name: u.first_name || u.username }} />
          <div className="grow"><b className="ellipsis">{u.first_name || u.username}</b>
            <span className="muted">@{u.username}{u.is_staff ? ` · ${t("staff")}` : ""}{u.is_active ? "" : ` · ${t("disabled")}`}</span></div>
          {!u.is_staff && <button className="btn ghost small" onClick={() => toggle(u)}>{u.is_active ? t("deactivate") : t("activate")}</button>}
        </div>
      ))}
    </Modal>
  );
}

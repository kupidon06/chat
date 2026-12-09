import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, getToken, openSocket, setToken } from "./api.js";
import { errorText, makeT } from "./i18n.js";
import Login from "./Login.jsx";
import Sidebar from "./Sidebar.jsx";
import Conversation from "./Conversation.jsx";
import Profile from "./Profile.jsx";
import { AddFriendModal, AdminModal, MyProfileModal } from "./Modals.jsx";
import { Avatar, Icon, IconButton } from "./ui.jsx";

const stored = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const asChat = (u, extra = {}) => ({
  is_friend: false, blocked: false, blocked_by_me: false, last_message: null, ...u, ...extra,
});

export default function App() {
  const [lang, setLang] = useState(stored("lang", "fr"));
  const [dark, setDark] = useState(stored("theme", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") === "dark");
  const [me, setMe] = useState(null);
  const [booting, setBooting] = useState(!!getToken());
  const [friends, setFriends] = useState([]);
  const [conn, setConn] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState({});
  const [unread, setUnread] = useState({});
  const [typing, setTyping] = useState({});
  const [online, setOnline] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [modal, setModal] = useState(null);
  const [toastText, setToastText] = useState("");
  const socket = useRef(null), toastTimer = useRef(null), activeRef = useRef(null), meRef = useRef(null), chatsRef = useRef([]);
  const t = useMemo(() => makeT(lang), [lang]);

  activeRef.current = activeId; meRef.current = me; chatsRef.current = friends;
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; keep("theme", dark ? "dark" : "light"); }, [dark]);
  useEffect(() => { document.documentElement.lang = lang; keep("lang", lang); }, [lang]);

  const toast = useCallback((text) => {
    setToastText(text); clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(""), 2600);
  }, []);
  const fail = useCallback((e) => toast(errorText(t, e)), [t, toast]);

  const logoutLocal = useCallback(() => {
    socket.current?.close(); setToken(null);
    setMe(null); setFriends([]); setConn(null); setActiveId(null); setMessages({}); setUnread({}); setInfoOpen(false);
  }, []);

  const loadAll = useCallback(async () => {
    const [user, list, current] = await Promise.all([api("/me/"), api("/chats/"), api("/connections/")]);
    setMe(user); setFriends(list); setConn(current);
  }, []);

  // Restauration de la session
  useEffect(() => {
    if (!getToken()) return;
    loadAll().catch((e) => e.status === 401 && logoutLocal()).finally(() => setBooting(false));
  }, [loadAll, logoutLocal]);

  const appendMessage = useCallback((m) => {
    const my = meRef.current.id, peer = m.sender === my ? m.recipient : m.sender;
    setMessages((all) => (all[peer]?.some((x) => x.id === m.id) ? all : { ...all, [peer]: [...(all[peer] || []), m] }));
    setFriends((fs) => fs.map((f) => (f.id === peer ? { ...f, last_message: m } : f)));
    if (!chatsRef.current.some((f) => f.id === peer)) loadAll().catch(() => {});
    if (m.sender !== my && activeRef.current !== peer) setUnread((u) => ({ ...u, [peer]: (u[peer] || 0) + 1 }));
    if (m.sender !== my && activeRef.current === peer) {
      api("/messages/read/", { method: "POST", body: { with: peer } }).catch(() => {});
    }
  }, [loadAll]);

  const deleteMessage = useCallback((m, scope) => {
    const my = meRef.current.id, peer = m.sender === my ? m.recipient : m.sender;
    const apply = () => {
      setMessages((all) => {
        const list = all[peer] || [];
        const next = scope === "all"
          ? list.map((x) => (x.id === m.id ? { ...x, deleted: true, text: "", file: null } : x))
          : list.filter((x) => x.id !== m.id);
        return { ...all, [peer]: next };
      });
      setFriends((fs) => fs.map((f) => (f.id === peer && f.last_message?.id === m.id
        ? { ...f, last_message: scope === "all" ? { ...f.last_message, deleted: true, text: "", file: null } : null }
        : f)));
    };
    api(`/messages/${m.id}/?scope=${scope}`, { method: "DELETE" }).then(apply).catch(fail);
  }, [fail]);

  const markBlocked = useCallback((id, blocked, byMe = false) => {
    setFriends((fs) => fs.map((f) => (f.id === id
      ? { ...f, blocked, blocked_by_me: blocked ? (f.blocked_by_me || byMe) : false }
      : f)));
  }, []);

  const blockUser = useCallback(async (u) => {
    if (u.blocked_by_me) return;
    if (!window.confirm(t("blockConfirm").replace("{name}", u.display_name))) return;
    try {
      await api("/blocks/", { method: "POST", body: { user_id: u.id } });
      markBlocked(u.id, true, true);
      toast(`${u.display_name} · ${t("blocked")}`);
    } catch (e) { fail(e); }
  }, [fail, markBlocked, t, toast]);

  const unblockUser = useCallback(async (u) => {
    try {
      await api(`/blocks/${u.id}/`, { method: "DELETE" });
      markBlocked(u.id, false);
      toast(t("unblock"));
    } catch (e) { fail(e); }
  }, [fail, markBlocked, t, toast]);

  // WebSocket temps réel
  useEffect(() => {
    if (!me?.id) return;
    const sock = openSocket((ev) => {
      const myId = meRef.current?.id;
      switch (ev.event) {
        case "socket": setOnline(ev.open); if (ev.open) loadAll().catch(() => {}); break;
        case "presence":
          if (ev.user.id === myId) setMe(ev.user);
          setFriends((fs) => fs.map((f) => (f.id === ev.user.id ? { ...f, ...ev.user } : f)));
          break;
        case "connection":
          setConn(ev.state === "opened" ? ev.connection : null);
          break;
        case "message": appendMessage(ev.message); break;
        case "messages_read": {
          const ids = new Set(ev.ids || []);
          if (!ids.size) break;
          setMessages((all) => ({
            ...all,
            [ev.by]: (all[ev.by] || []).map((m) => (ids.has(m.id) ? { ...m, read: true } : m)),
          }));
          break;
        }
        case "message_deleted": {
          // Une suppression « pour moi » ne concerne que la session qui l'a demandée.
          if (ev.by !== myId && !ev.deleted_for_all) break;
          const peer = ev.sender === myId ? ev.recipient : ev.sender;
          setMessages((all) => {
            const list = all[peer] || [];
            const next = ev.deleted_for_all
              ? list.map((m) => (m.id === ev.id ? { ...m, deleted: true, text: "", file: null } : m))
              : list.filter((m) => m.id !== ev.id);
            return { ...all, [peer]: next };
          });
          setFriends((fs) => fs.map((f) => (f.id === peer && f.last_message?.id === ev.id
            ? { ...f, last_message: ev.deleted_for_all ? { ...f.last_message, deleted: true, text: "", file: null } : null }
            : f)));
          break;
        }
        case "blocked":
        case "unblocked": {
          const other = ev.by === myId ? ev.user : ev.by;
          markBlocked(other, ev.event === "blocked", ev.by === myId);
          break;
        }
        case "typing":
          setTyping((x) => ({ ...x, [ev.from]: Date.now() }));
          setTimeout(() => setTyping((x) => (Date.now() - (x[ev.from] || 0) >= 3000 ? { ...x, [ev.from]: 0 } : x)), 3100);
          break;
        default:
      }
    }, () => !getToken());
    socket.current = sock;
    return () => sock.close();
  }, [me?.id, appendMessage, loadAll, markBlocked]);

  // Historique à l'ouverture d'une conversation
  useEffect(() => {
    if (activeId == null) return;
    setUnread((u) => ({ ...u, [activeId]: 0 }));
    api(`/messages/?with=${activeId}`).then((list) => setMessages((all) => ({ ...all, [activeId]: list }))).catch(fail);
  }, [activeId, fail]);

  const friend = friends.find((f) => f.id === activeId) || null;
  const peerId = conn ? (conn.caller === me?.id ? conn.callee : conn.caller) : null;
  const connected = !!friend && peerId === friend.id;

  async function toggleConnection() {
    try {
      if (connected) { await api(`/connections/${conn.id}/close/`, { method: "POST" }); toast(t("connClosed")); }
      else { await api("/connections/", { method: "POST", body: { callee: friend.id } }); toast(t("connOpened")); }
    } catch (e) { fail(e); }
  }
  const send = (text, replyTo) => api("/messages/", {
    method: "POST", body: { to: friend.id, text, reply_to: replyTo || undefined },
  }).then(appendMessage).catch(fail);
  const sendFile = (file, replyTo) => {
    const form = new FormData();
    form.append("to", friend.id); form.append("file", file);
    if (replyTo) form.append("reply_to", replyTo);
    return api("/messages/", { method: "POST", form }).then(appendMessage).catch(fail);
  };
  const changeActivity = (show) => api("/me/", { method: "PATCH", body: { show_activity: show } }).then(setMe).catch(fail);
  async function removeFriend() {
    await api(`/friends/${friend.id}/`, { method: "DELETE" }).catch(fail);
    setFriends((fs) => fs.map((f) => (f.id === friend.id ? { ...f, is_friend: false } : f)));
    setInfoOpen(false);
  }
  async function logout() {
    try { await api("/auth/logout/", { method: "POST" }); } catch { /* token peut être déjà invalide */ }
    logoutLocal();
  }
  function openChat(u) {
    setFriends((fs) => (fs.some((f) => f.id === u.id) ? fs : [asChat(u), ...fs]));
    setActiveId(u.id); setModal(null);
  }

  useEffect(() => {
    const h = (e) => {
      if (e.key !== "Escape") return;
      if (menuOpen) setMenuOpen(false); else setInfoOpen(false);
    };
    const click = (e) => { if (!e.target.closest(".menu,.menu-btn")) setMenuOpen(false); };
    document.addEventListener("keydown", h); document.addEventListener("click", click);
    return () => { document.removeEventListener("keydown", h); document.removeEventListener("click", click); };
  }, [menuOpen]);

  if (booting) return null;
  if (!me) return <Login t={t} lang={lang} setLang={setLang} onLogin={(u) => { setMe(u); loadAll(); }} />;

  const menu = (
    <>
      <IconButton className="menu-btn" name="menu" label={t("menu")} onClick={() => setMenuOpen((v) => !v)} />
      {menuOpen && (
        <div className="menu" role="menu">
          <button className="me" onClick={() => { setModal("me"); setMenuOpen(false); }}>
            <Avatar user={me} size={44} online={me.status === "active"} />
            <span className="grow" style={{ textAlign: "left" }}><b className="ellipsis">{me.display_name}</b><span className="muted">@{me.username}</span></span>
            <Icon name="edit" />
          </button>
          <button className="toggle-row" role="switch" aria-checked={!!me.show_activity}
            onClick={() => changeActivity(!me.show_activity)}>
            <Icon name={me.show_activity ? "eye" : "eyeOff"} />
            <span className="grow">{t("showActivity")}</span>
            <span className={`switch${me.show_activity ? " on" : ""}`} aria-hidden="true" />
          </button>
          <button onClick={() => { setModal("add"); setMenuOpen(false); }}><Icon name="userPlus" />{t("newChat")}</button>
          <button onClick={() => { setModal("me"); setMenuOpen(false); }}><Icon name="user" />{t("myProfile")}</button>
          {me.is_staff && <button onClick={() => { setModal("admin"); setMenuOpen(false); }}><Icon name="shield" />{t("admin")}</button>}
          <button onClick={() => setDark(!dark)}><Icon name="moon" />{dark ? t("lightMode") : t("darkMode")}</button>
          <button onClick={() => setLang(lang === "fr" ? "ru" : "fr")}><Icon name="globe" />{t("language")}</button>
          <button onClick={logout}><Icon name="logout" />{t("logout")}</button>
        </div>
      )}
    </>
  );

  return (
    <>
      <div className={`app${friend ? " chat-open" : ""}${infoOpen && friend ? " info-open" : ""}`}>
        <Sidebar t={t} lang={lang} me={me} friends={friends} activeId={activeId} unread={unread}
          inCallWith={peerId} onSelect={(id) => { setActiveId(id); }} menu={menu} />
        {friend ? (
          <Conversation t={t} lang={lang} me={me} friend={friend} messages={messages[friend.id] || []}
            connected={connected} typing={Date.now() - (typing[friend.id] || 0) < 3000}
            onToggleConnection={toggleConnection} onSend={send} onSendFile={sendFile}
            onTyping={() => socket.current?.send({ type: "typing", to: friend.id })}
            onBack={() => { setActiveId(null); setInfoOpen(false); }}
            onToggleInfo={() => setInfoOpen((v) => !v)} infoOpen={infoOpen} toast={toast}
            onDelete={deleteMessage} onBlock={blockUser} onUnblock={unblockUser} />
        ) : (
          <main className="conversation"><p className="empty" style={{ margin: "auto" }}>{t("pickChat")}</p></main>
        )}
        {infoOpen && friend && <>
          <div className="scrim" onClick={() => setInfoOpen(false)} />
          <Profile t={t} friend={friend} messages={messages[friend.id] || []} onClose={() => setInfoOpen(false)}
            onRemove={removeFriend} onBlock={blockUser} onUnblock={unblockUser} />
        </>}
      </div>
      {modal === "add" && <AddFriendModal t={t} toast={toast} onClose={() => setModal(null)}
        onOpen={openChat}
        onAdded={(f) => setFriends((fs) => (fs.some((x) => x.id === f.id)
          ? fs.map((x) => (x.id === f.id ? { ...x, ...f, is_friend: true } : x))
          : [asChat(f, { is_friend: true }), ...fs]))} />}
      {modal === "me" && <MyProfileModal t={t} me={me} toast={toast} onClose={() => setModal(null)}
        onSaved={(u) => setMe((old) => ({ ...old, ...u }))} />}
      {modal === "admin" && <AdminModal t={t} toast={toast} onClose={() => setModal(null)} />}
      {!online && <div className="offline" role="alert">{t("offline")}</div>}
      {toastText && <div className="toast" role="status">{toastText}</div>}
    </>
  );
}

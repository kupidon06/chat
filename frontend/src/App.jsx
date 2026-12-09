import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, getToken, openSocket, setToken } from "./api.js";
import { errorText, makeT } from "./i18n.js";
import { keyOf, sortChats } from "./chat.js";
import Login from "./Login.jsx";
import Rail from "./Rail.jsx";
import Sidebar from "./Sidebar.jsx";
import Conversation from "./Conversation.jsx";
import InfoPanel from "./InfoPanel.jsx";
import useCall from "./useCall.js";
import CallOverlay from "./CallOverlay.jsx";
import { AddMembersModal, AdminModal, CreateGroupModal, MyProfileModal, NewChatModal } from "./Modals.jsx";

const stored = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

const asDirect = (u, extra = {}) => ({
  kind: "direct", is_friend: false, blocked: false, blocked_by_me: false, last_message: null, ...u, ...extra,
});

export default function App() {
  const [lang, setLang] = useState(stored("lang", "fr"));
  const [theme, setTheme] = useState(stored("theme", "dark"));
  const [me, setMe] = useState(null);
  const [booting, setBooting] = useState(!!getToken());
  const [chats, setChats] = useState([]);
  const [conn, setConn] = useState(null);
  const [activeKey, setActiveKey] = useState(null);
  const [messages, setMessages] = useState({});
  const [unread, setUnread] = useState({});
  const [typing, setTyping] = useState({});
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [online, setOnline] = useState(true);
  const [infoOpen, setInfoOpen] = useState(false);
  const [modal, setModal] = useState(null);
  const [toastText, setToastText] = useState("");

  const socket = useRef(null), toastTimer = useRef(null);
  const meRef = useRef(null), chatsRef = useRef([]), activeKeyRef = useRef(null);
  const t = useMemo(() => makeT(lang), [lang]);

  meRef.current = me; chatsRef.current = chats; activeKeyRef.current = activeKey;

  useEffect(() => { document.documentElement.dataset.theme = theme; keep("theme", theme); }, [theme]);

  // iOS : suit la hauteur réellement visible pour que le clavier ne cache pas la saisie.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const apply = () => document.documentElement.style.setProperty("--app-h", `${Math.round(vv.height)}px`);
    apply();
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    return () => {
      vv.removeEventListener("resize", apply);
      vv.removeEventListener("scroll", apply);
      document.documentElement.style.removeProperty("--app-h");
    };
  }, []);
  useEffect(() => { document.documentElement.lang = lang; keep("lang", lang); }, [lang]);

  const toast = useCallback((text) => {
    setToastText(text); clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(""), 2600);
  }, []);
  const fail = useCallback((e) => toast(errorText(t, e)), [t, toast]);

  const { call, audioRef, startCall, accept, decline, hangup, toggleMute, handleEvent: onCallEvent } =
    useCall({ socket, toast, t });

  const logoutLocal = useCallback(() => {
    socket.current?.close(); setToken(null);
    setMe(null); setChats([]); setConn(null); setActiveKey(null);
    setMessages({}); setUnread({}); setInfoOpen(false);
  }, []);

  const loadAll = useCallback(async () => {
    const [user, direct, groups, current] = await Promise.all([
      api("/me/"), api("/chats/"), api("/groups/"), api("/connections/"),
    ]);
    setMe(user);
    setChats(sortChats([...direct.map((u) => asDirect(u)), ...groups]));
    setConn(current);
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    loadAll().catch((e) => e.status === 401 && logoutLocal()).finally(() => setBooting(false));
  }, [loadAll, logoutLocal]);

  const active = chats.find((c) => keyOf(c) === activeKey) || null;

  const appendMessage = useCallback((m, kind) => {
    const my = meRef.current?.id;
    const key = kind === "group" ? "g" + m.group : "u" + (m.sender === my ? m.recipient : m.sender);
    setMessages((all) => (all[key]?.some((x) => x.id === m.id) ? all : { ...all, [key]: [...(all[key] || []), m] }));
    setChats((list) => {
      const index = list.findIndex((c) => keyOf(c) === key);
      if (index < 0) { loadAll().catch(() => {}); return list; }
      const next = [...list];
      next[index] = { ...next[index], last_message: m };
      return sortChats(next);
    });
    if (m.sender !== my && activeKeyRef.current !== key) {
      setUnread((u) => ({ ...u, [key]: (u[key] || 0) + 1 }));
    }
    if (kind === "direct" && m.sender !== my && activeKeyRef.current === key) {
      api("/messages/read/", { method: "POST", body: { with: m.sender } }).catch(() => {});
    }
  }, [loadAll]);

  const deleteMessage = useCallback((m, scope) => {
    const chat = chatsRef.current.find((c) => keyOf(c) === activeKeyRef.current);
    if (!chat) return;
    const key = keyOf(chat);
    const path = chat.kind === "group"
      ? `/groups/${chat.id}/messages/${m.id}/?scope=${scope}`
      : `/messages/${m.id}/?scope=${scope}`;
    const apply = () => {
      setMessages((all) => {
        const list = all[key] || [];
        const next = scope === "all"
          ? list.map((x) => (x.id === m.id ? { ...x, deleted: true, text: "", file: null } : x))
          : list.filter((x) => x.id !== m.id);
        return { ...all, [key]: next };
      });
      setChats((list) => list.map((c) => (keyOf(c) === key && c.last_message?.id === m.id
        ? { ...c, last_message: scope === "all" ? { ...c.last_message, deleted: true, text: "", file: null } : null }
        : c)));
    };
    api(path, { method: "DELETE" }).then(apply).catch(fail);
  }, [fail]);

  const markBlocked = useCallback((id, blocked, byMe = false) => {
    setChats((list) => list.map((c) => (c.kind === "direct" && c.id === id
      ? { ...c, blocked, blocked_by_me: blocked ? (c.blocked_by_me || byMe) : false }
      : c)));
  }, []);

  const blockUser = useCallback(async (chat) => {
    if (chat.blocked_by_me) return;
    if (!window.confirm(t("blockConfirm").replace("{name}", chat.display_name))) return;
    try {
      await api("/blocks/", { method: "POST", body: { user_id: chat.id } });
      markBlocked(chat.id, true, true);
    } catch (e) { fail(e); }
  }, [fail, markBlocked, t]);

  const reportMessage = useCallback(async (m, chat) => {
    if (!window.confirm(t("reportConfirm"))) return;
    try {
      await api("/reports/", { method: "POST", body: {
        user_id: m.sender, message_id: m.id, group_id: chat.kind === "group" ? chat.id : null,
      } });
      toast(t("reported"));
    } catch (e) { fail(e); }
  }, [fail, t, toast]);

  const unblockUser = useCallback(async (chat) => {
    try {
      await api(`/blocks/${chat.id}/`, { method: "DELETE" });
      markBlocked(chat.id, false);
    } catch (e) { fail(e); }
  }, [fail, markBlocked]);

  // WebSocket temps réel
  useEffect(() => {
    if (!me?.id) return;
    const sock = openSocket((ev) => {
      const myId = meRef.current?.id;
      switch (ev.event) {
        case "socket": setOnline(ev.open); if (ev.open) loadAll().catch(() => {}); break;
        case "presence":
          if (ev.user.id === myId) setMe(ev.user);
          setChats((list) => list.map((c) => (c.kind === "direct" && c.id === ev.user.id ? { ...c, ...ev.user } : c)));
          break;
        case "connection": setConn(ev.state === "opened" ? ev.connection : null); break;
        case "message": appendMessage(ev.message, "direct"); break;
        case "group_message":
          appendMessage(ev.message, "group");
          if (!chatsRef.current.some((c) => c.kind === "group" && c.id === ev.group)) loadAll().catch(() => {});
          break;
        case "group_new":
          setChats((list) => (list.some((c) => c.kind === "group" && c.id === ev.group.id)
            ? list : sortChats([...list, ev.group])));
          break;
        case "group_updated":
          setChats((list) => sortChats(list.map((c) => (c.kind === "group" && c.id === ev.group.id ? ev.group : c))));
          break;
        case "group_removed":
          setChats((list) => list.filter((c) => !(c.kind === "group" && c.id === ev.group)));
          if (activeKeyRef.current === "g" + ev.group) { setActiveKey(null); setInfoOpen(false); }
          break;
        case "messages_read": {
          const ids = new Set(ev.ids || []);
          if (!ids.size) break;
          setMessages((all) => ({
            ...all,
            ["u" + ev.by]: (all["u" + ev.by] || []).map((m) => (ids.has(m.id) ? { ...m, read: true } : m)),
          }));
          break;
        }
        case "message_deleted": {
          if (ev.by !== myId && !ev.deleted_for_all) break;
          const key = "u" + (ev.sender === myId ? ev.recipient : ev.sender);
          setMessages((all) => {
            const list = all[key] || [];
            const next = ev.deleted_for_all
              ? list.map((m) => (m.id === ev.id ? { ...m, deleted: true, text: "", file: null } : m))
              : list.filter((m) => m.id !== ev.id);
            return { ...all, [key]: next };
          });
          break;
        }
        case "group_message_deleted": {
          if (ev.by !== myId && !ev.deleted_for_all) break;
          const key = "g" + ev.group;
          setMessages((all) => {
            const list = all[key] || [];
            const next = ev.deleted_for_all
              ? list.map((m) => (m.id === ev.id ? { ...m, deleted: true, text: "", file: null } : m))
              : list.filter((m) => m.id !== ev.id);
            return { ...all, [key]: next };
          });
          break;
        }
        case "blocked":
        case "unblocked": {
          const other = ev.by === myId ? ev.user : ev.by;
          markBlocked(other, ev.event === "blocked", ev.by === myId);
          break;
        }
        case "call": onCallEvent(ev); break;
        case "typing": {
          const key = ev.group ? "g" + ev.group : "u" + ev.from;
          setTyping((x) => ({ ...x, [key]: Date.now() }));
          setTimeout(() => setTyping((x) => (Date.now() - (x[key] || 0) >= 3000 ? { ...x, [key]: 0 } : x)), 3100);
          break;
        }
        default:
      }
    }, () => !getToken());
    socket.current = sock;
    return () => sock.close();
  }, [me?.id, appendMessage, loadAll, markBlocked, onCallEvent]);

  // Chargement de l'historique
  useEffect(() => {
    if (!active) return;
    const key = keyOf(active);
    setUnread((u) => ({ ...u, [key]: 0 }));
    const path = active.kind === "group"
      ? `/groups/${active.id}/messages/`
      : `/messages/?with=${active.id}`;
    api(path).then((list) => setMessages((all) => ({ ...all, [key]: list }))).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, active?.kind, active?.id, fail]);


  const send = (text, replyTo) => {
    if (!active) return;
    const body = { text, reply_to: replyTo || undefined };
    if (active.kind === "group") {
      return api(`/groups/${active.id}/messages/`, { method: "POST", body })
        .then((m) => appendMessage(m, "group")).catch(fail);
    }
    return api("/messages/", { method: "POST", body: { to: active.id, ...body } })
      .then((m) => appendMessage(m, "direct")).catch(fail);
  };

  const sendFile = (file, replyTo) => {
    if (!active) return;
    const form = new FormData();
    form.append("file", file);
    if (replyTo) form.append("reply_to", replyTo);
    if (active.kind === "group") {
      return api(`/groups/${active.id}/messages/`, { method: "POST", form })
        .then((m) => appendMessage(m, "group")).catch(fail);
    }
    form.append("to", active.id);
    return api("/messages/", { method: "POST", form }).then((m) => appendMessage(m, "direct")).catch(fail);
  };

  const changeActivity = (show) => api("/me/", { method: "PATCH", body: { show_activity: show } }).then(setMe).catch(fail);

  function openChat(chat) {
    setChats((list) => (list.some((c) => keyOf(c) === keyOf(chat)) ? list : sortChats([...list, chat])));
    setActiveKey(keyOf(chat)); setInfoOpen(false); setModal(null);
  }
  function openUser(user) {
    const existing = chatsRef.current.find((c) => c.kind === "direct" && c.id === user.id);
    openChat(existing || asDirect(user));
  }

  async function removeFriend() {
    if (!active || active.kind !== "direct") return;
    await api(`/friends/${active.id}/`, { method: "DELETE" }).catch(fail);
    setChats((list) => list.map((c) => (c.kind === "direct" && c.id === active.id ? { ...c, is_friend: false } : c)));
  }

  async function leaveGroup() {
    if (!active || active.kind !== "group") return;
    try {
      await api(`/groups/${active.id}/`, { method: "DELETE" });
      setChats((list) => list.filter((c) => keyOf(c) !== keyOf(active)));
      setActiveKey(null); setInfoOpen(false);
    } catch (e) { fail(e); }
  }

  async function renameGroup(name) {
    if (!active || active.kind !== "group") return;
    try {
      const group = await api(`/groups/${active.id}/`, { method: "PATCH", body: { name } });
      setChats((list) => list.map((c) => (keyOf(c) === keyOf(group) ? group : c)));
    } catch (e) { fail(e); }
  }

  async function removeMember(user) {
    if (!active || active.kind !== "group") return;
    try {
      const group = await api(`/groups/${active.id}/members/${user.id}/`, { method: "DELETE" });
      if (group) setChats((list) => list.map((c) => (keyOf(c) === "g" + group.id ? group : c)));
    } catch (e) { fail(e); }
  }

  async function logout() {
    try { await api("/auth/logout/", { method: "POST" }); } catch { /* déjà déconnecté */ }
    logoutLocal();
  }

  if (booting) return null;
  if (!me) return <Login t={t} lang={lang} setLang={setLang} onLogin={(u) => { setMe(u); loadAll(); }} />;

  const activeKeyNow = active ? keyOf(active) : null;
  const typingNow = !!active && Date.now() - (typing[activeKeyNow] || 0) < 3000;
  const unreadTotal = Object.values(unread).reduce((n, v) => n + v, 0);

  return (
    <>
      <div className={`app${active ? " chat-open" : ""}${infoOpen && active ? " info-open" : ""}`}>
        <Rail t={t} me={me} theme={theme} filter={filter} unreadTotal={unreadTotal}
          onFilter={setFilter} onNewChat={() => setModal("new")} onNewGroup={() => setModal("group")}
          onMyProfile={() => setModal("me")} onAdmin={() => setModal("admin")}
          onLogout={logout} onToggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
          onChangeActivity={changeActivity} onToggleLang={() => setLang(lang === "fr" ? "ru" : "fr")}
          onSoon={(label) => toast(`${label} · ${t("soon")}`)} />

        <Sidebar t={t} lang={lang} me={me} chats={chats} activeKey={activeKey} unread={unread}
          typing={typing} filter={filter} query={query} onQuery={setQuery}
          onSelect={openChat} onNewChat={() => setModal("new")} />

        {active ? (
          <Conversation t={t} lang={lang} me={me} chat={active} messages={messages[activeKeyNow] || []}
            typing={typingNow} onCall={startCall} onSend={send} onSendFile={sendFile}
            onTyping={() => socket.current?.send(active.kind === "group"
              ? { type: "typing", group: active.id } : { type: "typing", to: active.id })}
            onBack={() => { setActiveKey(null); setInfoOpen(false); }}
            onToggleInfo={() => setInfoOpen((v) => !v)} infoOpen={infoOpen} toast={toast}
            onDelete={deleteMessage} onBlock={blockUser} onUnblock={unblockUser} onReport={reportMessage} />
        ) : (
          <main className="conversation idle">
            <div className="pattern" aria-hidden="true" />
            <p className="empty">{t("pickChat")}</p>
          </main>
        )}

        {infoOpen && active && (
          <>
            <div className="scrim" onClick={() => setInfoOpen(false)} />
            <InfoPanel t={t} me={me} chat={active} messages={messages[activeKeyNow] || []}
              onClose={() => setInfoOpen(false)} onRemoveFriend={removeFriend}
              onBlock={blockUser} onUnblock={unblockUser}
              onAddMember={() => setModal("members")} onRemoveMember={removeMember}
              onLeave={leaveGroup} onRename={renameGroup} />
          </>
        )}
      </div>

      {modal === "new" && <NewChatModal t={t} toast={toast} onClose={() => setModal(null)}
        onOpen={openUser} onNewGroup={() => setModal("group")}
        onAdded={(f) => setChats((list) => (list.some((c) => c.kind === "direct" && c.id === f.id)
          ? list.map((c) => (c.kind === "direct" && c.id === f.id ? { ...c, ...f, is_friend: true } : c))
          : sortChats([...list, asDirect(f, { is_friend: true })])))} />}
      {modal === "group" && <CreateGroupModal t={t} toast={toast} onClose={() => setModal(null)}
        onCreated={(group) => openChat(group)} />}
      {modal === "members" && active?.kind === "group" && (
        <AddMembersModal t={t} group={active} toast={toast} onClose={() => setModal(null)}
          onUpdated={(group) => setChats((list) => list.map((c) => (keyOf(c) === keyOf(group) ? group : c)))} />
      )}
      {modal === "me" && <MyProfileModal t={t} me={me} toast={toast} onClose={() => setModal(null)}
        onSaved={(u) => setMe((old) => ({ ...old, ...u }))} />}
      {modal === "admin" && <AdminModal t={t} toast={toast} onClose={() => setModal(null)} />}

      <audio ref={audioRef} autoPlay playsInline style={{ display: "none" }} />
      {call && <CallOverlay call={call} t={t} audioRef={audioRef}
        onAccept={accept} onDecline={decline} onHangup={hangup} onMute={toggleMute} />}
      {!online && <div className="offline" role="alert">{t("offline")}</div>}
      {toastText && <div className="toast" role="status">{toastText}</div>}
    </>
  );
}

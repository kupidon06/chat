import React, { useEffect, useMemo, useRef, useState } from "react";
import { fileUrl } from "./api.js";
import { Avatar, Icon, formatClock, formatDay, formatTime, sameDay } from "./ui.jsx";
import { AudioPlayer, FileCard, Highlight, Lightbox, LinkPreview, LinkText, firstUrl } from "./RichText.jsx";
import { chatName, isGroup } from "./chat.js";

const EMOJIS = ["😊", "😂", "😍", "🥰", "😎", "🤔", "👍", "👌", "🙏", "👏", "💪", "🔥", "🎉", "❤️", "☕", "✅", "😢", "😮"];
const PREVIEW_MAX = 90;

function previewOf(m, me, chat, t) {
  if (!m) return "";
  if (m.deleted) return t("deletedMessage");
  const body = m.text || m.file_name || m.file?.name || "";
  const short = body.length > PREVIEW_MAX ? body.slice(0, PREVIEW_MAX) + "…" : body;
  const who = m.sender === me?.id ? t("you") : isGroup(chat) ? m.sender_name || chatName(chat) : chatName(chat);
  return `${who} : ${short}`;
}

function Bubble({ t, lang, me, chat, m, first, last, mine, query, hit, onContext, onImage }) {
  const f = m.file;
  const pressTimer = useRef(null), pressStart = useRef(null), moved = useRef(false);
  const clearPress = () => { clearTimeout(pressTimer.current); pressStart.current = null; };
  const onDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    moved.current = false;
    pressStart.current = { x: e.clientX, y: e.clientY };
    clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => { if (!moved.current) onContext(m); }, 450);
  };
  const onMove = (e) => {
    if (!pressStart.current) return;
    if (Math.abs(e.clientX - pressStart.current.x) > 10 || Math.abs(e.clientY - pressStart.current.y) > 10) {
      moved.current = true; clearTimeout(pressTimer.current);
    }
  };
  useEffect(() => () => clearTimeout(pressTimer.current), []);
  const sender = isGroup(chat) ? (chat.members || []).find((u) => u.id === m.sender) : null;
  const incomingGroup = isGroup(chat) && !mine;

  return (
    <div id={`msg-${chat.kind}-${chat.id}-${m.id}`}
      className={`row${mine ? " me" : ""}${first ? " first" : ""}${last ? " last" : ""}${hit ? " hit" : ""}`}>
      <div className={`msg${m.deleted ? " gone" : ""}`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={clearPress}
        onPointerLeave={clearPress} onPointerCancel={clearPress}
        onContextMenu={(e) => { e.preventDefault(); clearPress(); onContext(m); }}>
        {incomingGroup && first && (
          <span className="sender" style={{ color: sender?.color || "var(--accent)" }}>{m.sender_name}</span>
        )}
        {m.reply && (
          <button type="button" className="quote"
            onClick={() => document.getElementById(`msg-${chat.kind}-${chat.id}-${m.reply.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
            <b>{m.reply.sender === me.id ? t("you") : m.reply.sender_name || chatName(chat)}</b>
            <span className="ellipsis">{previewOf(m.reply, me, chat, t)}</span>
          </button>
        )}
        {f?.kind === "image" && !m.deleted && (
          <button type="button" className="imgbtn" onClick={() => onImage(f)} title={f.name}>
            <img src={fileUrl(f.url)} alt={f.name} loading="lazy" decoding="async" />
          </button>
        )}
        {f?.kind === "audio" && !m.deleted && <AudioPlayer f={f} t={t} />}
        {f?.kind === "file" && !m.deleted && <FileCard f={f} t={t} />}
        {m.deleted
          ? <div className="text deleted">{t("deletedMessage")}</div>
          : m.text && <Highlight text={m.text} query={query} />}
        {!m.deleted && !m.file && !query && firstUrl(m.text) && <LinkPreview url={firstUrl(m.text)} />}
        <span className="stamp">
          <time>{formatTime(m.created_at, lang)}</time>
          {mine && <span className={`ticks${m.read ? " read" : ""}`} role="img"
            aria-label={m.read ? t("seen") : t("sent")} title={m.read ? t("seen") : t("sent")}>
            <Icon name={m.read && !isGroup(chat) ? "checks" : "check"} />
          </span>}
        </span>
      </div>
    </div>
  );
}

export default function Conversation({
  t, lang, me, chat, messages, typing, typingLabel,
  onCall, onSend, onSendFile, onTyping, onBack, onToggleInfo, infoOpen, toast,
  onDelete, onBlock, onUnblock, onReport,
}) {
  const [text, setText] = useState("");
  const [emojis, setEmojis] = useState(false);
  const [reply, setReply] = useState(null);
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const [atBottom, setAtBottom] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [ctx, setCtx] = useState(null);
  const [finding, setFinding] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [hitIndex, setHitIndex] = useState(0);
  const box = useRef(null), input = useRef(null), file = useRef(null), recorder = useRef(null);
  const lastTyping = useRef(0), dragDepth = useRef(0);
  const coarse = matchMedia("(pointer:coarse)").matches;
  const group = isGroup(chat);

  const hits = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    return messages.filter((m) => !m.deleted && `${m.text || ""} ${m.file?.name || ""} ${m.sender_name || ""}`.toLowerCase().includes(q));
  }, [messages, findQuery]);

  useEffect(() => { setText(""); setEmojis(false); setReply(null); setFinding(false); setFindQuery(""); }, [chat.id, chat.kind]);
  useEffect(() => {
    const b = box.current;
    if (b && (atBottom || messages.at(-1)?.sender === me.id)) b.scrollTop = b.scrollHeight;
  }, [messages, typing, chat.id]);
  useEffect(() => {
    const i = input.current; if (!i) return;
    i.style.height = "auto"; i.style.height = i.scrollHeight + "px";
  }, [text]);
  useEffect(() => { setHitIndex(0); }, [findQuery]);
  useEffect(() => {
    if (!recording) { setRecordSecs(0); return undefined; }
    const timer = setInterval(() => setRecordSecs((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const blocked = !group && !!chat.blocked;
  const sendText = () => {
    if (!text.trim()) return;
    onSend(text.trim(), reply?.id);
    setText(""); setEmojis(false); setReply(null);
  };
  const sendFiles = (list) => {
    [...list].forEach((f) => onSendFile(f, reply?.id));
    setReply(null);
  };
  const submit = (e) => {
    e?.preventDefault();
    if (!text.trim()) return startStopRecording();
    sendText();
  };

  async function startStopRecording() {
    if (recording) { recorder.current?.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast(t("micDenied")); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const supported = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]
        .find((type) => MediaRecorder.isTypeSupported?.(type));
      const rec = supported ? new MediaRecorder(stream, { mimeType: supported }) : new MediaRecorder(stream);
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        setRecording(false);
        const type = rec.mimeType || supported || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        if (!chunks.length) { toast(t("micDenied")); return; }
        onSendFile(new File([new Blob(chunks, { type })],
          `voice-${Date.now()}.${ext}`, { type }));
      };
      rec.start(); recorder.current = rec; setRecording(true);
    } catch { toast(t("micDenied")); }
  }

  const onKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !coarse) {
      e.preventDefault();
      if (text.trim()) sendText();
    }
  };
  const onInput = (e) => {
    setText(e.target.value);
    if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); onTyping(); }
  };
  const onScroll = () => { const b = box.current; setAtBottom(b.scrollHeight - b.scrollTop - b.clientHeight < 120); };

  const onDrop = (e) => {
    e.preventDefault(); dragDepth.current = 0; setDragging(false);
    if (e.dataTransfer.files?.length) sendFiles(e.dataTransfer.files);
  };
  const onDragEnter = (e) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault(); dragDepth.current += 1; setDragging(true);
  };
  const onDragLeave = () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); };
  const onPaste = (e) => {
    const files = e.clipboardData?.files;
    if (files?.length) { e.preventDefault(); sendFiles(files); }
  };

  const hitId = hits.length ? `msg-${chat.kind}-${chat.id}-${hits[Math.min(hitIndex, hits.length - 1)].id}` : null;
  useEffect(() => {
    if (!hitId) return;
    document.getElementById(hitId)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [hitId]);

  const status = typing ? typingLabel || t("typing")
    : group ? `${chat.member_count || (chat.members || []).length} ${t("members")}`
    : chat.busy ? t("busy") : chat.status === "active" ? t("active") : t("inactive");

  const closeFind = () => { setFinding(false); setFindQuery(""); };

  return (
    <main className="conversation" onDragEnter={onDragEnter} onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave} onDrop={onDrop}>
      <div className="pattern" aria-hidden="true" />

      <header className="head">
        <button className="icon back" onClick={onBack} aria-label={t("back")}><Icon name="back" /></button>
        <button className="who" onClick={onToggleInfo}>
          <Avatar user={chat} online={!group && chat.status === "active"} />
          <span className="grow">
            <b className="ellipsis">{chatName(chat)}</b>
            <span className={`ellipsis muted${typing ? " typing" : ""}`}>{status}</span>
          </span>
        </button>
        {!group && (
          <button className="icon" onClick={() => onCall(chat)} aria-label={t("call")} title={t("call")}>
            <Icon name="phone" />
          </button>
        )}
        <button className="icon" aria-pressed={finding} onClick={() => (finding ? closeFind() : setFinding(true))}
          aria-label={t("searchInChat")} title={t("searchInChat")}><Icon name="search" /></button>
        <button className="icon" onClick={onToggleInfo} aria-pressed={infoOpen} aria-label={t("profile")} title={t("profile")}>
          <Icon name="panel" />
        </button>
      </header>

      {finding && (
        <div className="finder">
          <input autoFocus placeholder={t("searchInChat")} aria-label={t("searchInChat")}
            value={findQuery} onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); setHitIndex((i) => (i + (e.shiftKey ? -1 : 1) + hits.length) % Math.max(1, hits.length)); }
              if (e.key === "Escape") closeFind();
            }} />
          <span className="muted" role="status">{findQuery ? `${hits.length ? hitIndex + 1 : 0}/${hits.length}` : ""}</span>
          <button className="icon" onClick={() => setHitIndex((i) => (i - 1 + Math.max(1, hits.length)) % Math.max(1, hits.length))} aria-label="↑"><Icon name="up" /></button>
          <button className="icon" onClick={() => setHitIndex((i) => (i + 1) % Math.max(1, hits.length))} aria-label="↓"><Icon name="down" /></button>
          <button className="icon" onClick={closeFind} aria-label={t("close")}><Icon name="close" /></button>
        </div>
      )}

      <div className="messages" ref={box} onScroll={onScroll} role="log">
        {messages.map((m, i) => {
          const prev = messages[i - 1], next = messages[i + 1];
          return (
            <React.Fragment key={m.id}>
              {(!prev || !sameDay(prev.created_at, m.created_at)) && (
                <div className="date">{sameDay(m.created_at, Date.now()) ? t("today") : formatDay(m.created_at, lang)}</div>
              )}
              <Bubble t={t} lang={lang} me={me} chat={chat} m={m} query={findQuery}
                hit={hitId === `msg-${chat.kind}-${chat.id}-${m.id}`}
                mine={m.sender === me.id}
                first={!prev || prev.sender !== m.sender} last={!next || next.sender !== m.sender}
                onContext={setCtx} onImage={setViewer} />
            </React.Fragment>
          );
        })}
        {!messages.length && <p className="empty">{t("firstMessage")}</p>}
      </div>

      {!atBottom && (
        <button className="icon jump" onClick={() => box.current.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" })} aria-label="↓">
          <Icon name="down" />
        </button>
      )}
      {dragging && <div className="dropzone"><Icon name="clip" /><b>{t("dropHere")}</b></div>}
      {viewer && <Lightbox file={viewer} t={t} onClose={() => setViewer(null)} />}

      {ctx && (
        <div className="ctx-bg" onMouseDown={(e) => e.target === e.currentTarget && setCtx(null)}>
          <div className="ctx" role="menu">
            <div className="ctx-head">
              <b>{ctx.sender === me.id ? t("you") : ctx.sender_name || chatName(chat)}</b>
              <span className="muted ellipsis">{previewOf(ctx, me, chat, t)}</span>
            </div>
            {!ctx.deleted && (
              <button onClick={() => { setReply(ctx); setCtx(null); }}><Icon name="reply" />{t("reply")}</button>
            )}
            {ctx.text && !ctx.deleted && (
              <button onClick={() => {
                navigator.clipboard?.writeText(ctx.text).then(() => toast(t("copied"))).catch(() => {});
                setCtx(null);
              }}><Icon name="copy" />{t("copyText")}</button>
            )}
            <button onClick={() => { onDelete(ctx, "me"); setCtx(null); }}><Icon name="trash" />{t("deleteForMe")}</button>
            {ctx.sender === me.id && !ctx.deleted && (
              <button className="danger" onClick={() => { onDelete(ctx, "all"); setCtx(null); }}>
                <Icon name="trash" />{t("deleteForAll")}
              </button>
            )}
            {ctx.sender !== me.id && (
              <button onClick={() => { setCtx(null); onReport(ctx, chat); }}><Icon name="alert" />{t("report")}</button>
            )}
            <button onClick={() => setCtx(null)}><Icon name="close" />{t("cancel")}</button>
          </div>
        </div>
      )}

      <form className="composer" onSubmit={submit}>
        {blocked ? (
          <div className="banner">
            <span className="grow">{chat.blocked_by_me ? `${t("blockedNotice")} ${t("unblockToChat")}` : t("blockedByThem")}</span>
            {chat.blocked_by_me && <button type="button" className="btn" onClick={() => onUnblock(chat)}>{t("unblock")}</button>}
          </div>
        ) : (
          <>
            {reply && (
              <div className="replying">
                <div className="grow">
                  <b>{t("replyingTo")}</b>
                  <span className="ellipsis muted">{previewOf(reply, me, chat, t)}</span>
                </div>
                <button type="button" className="icon" onClick={() => setReply(null)} aria-label={t("cancel")}>
                  <Icon name="close" />
                </button>
              </div>
            )}
            {emojis && (
              <div className="emojis">
                {EMOJIS.map((x) => (
                  <button type="button" key={x} onClick={() => {
                    const i = input.current;
                    i.setRangeText(x, i.selectionStart, i.selectionEnd, "end");
                    setText(i.value); i.focus();
                  }}>{x}</button>
                ))}
              </div>
            )}
            {recording && (
              <div className="recording" role="status">
                <span className="dot" />{t("recording")} {formatClock(recordSecs)} · {t("tapToStop")}
              </div>
            )}
            <div className="box">
              <button type="button" className="icon" onClick={() => file.current.click()} aria-label={t("attach")} title={t("attach")}>
                <Icon name="clip" />
              </button>
              <textarea ref={input} rows={1} value={text} placeholder={t("message")} aria-label={t("message")}
                onChange={onInput} onKeyDown={onKey} onPaste={onPaste}
                onFocus={() => setTimeout(() => {
                  input.current?.scrollIntoView({ block: "nearest" });
                  if (box.current) box.current.scrollTop = box.current.scrollHeight;
                }, 280)} />
              <button type="button" className="icon" onClick={() => setEmojis((v) => !v)} aria-label={t("emoji")} title={t("emoji")} aria-expanded={emojis}>
                <Icon name="smile" />
              </button>
              <input type="file" hidden ref={file}
                onChange={(e) => { const f = e.target.files[0]; if (f) sendFiles([f]); e.target.value = ""; }} />
              <button type="submit" className={`icon send${text.trim() || recording ? " has" : ""}`}
                aria-label={text.trim() ? t("send") : recording ? t("stopRecord") : t("record")}>
                <Icon name={text.trim() ? "send" : recording ? "pause" : "mic"} />
              </button>
            </div>
          </>
        )}
      </form>
    </main>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { fileUrl } from "./api.js";
import { Avatar, Icon, IconButton, formatTime, sameDay } from "./ui.jsx";
import { FileCard, Lightbox, LinkPreview, LinkText, firstUrl } from "./RichText.jsx";

const EMOJIS = ["😊", "😂", "😍", "🥰", "😎", "🤔", "👍", "👌", "🙏", "👏", "💪", "🔥", "🎉", "❤️", "☕", "✅", "😢", "😮"];
const PREVIEW_MAX = 90;

function previewOf(reply) {
  if (!reply) return "";
  if (reply.deleted) return "🚫";
  const body = reply.text || reply.file_name || reply.file?.name || "";
  return body.length > PREVIEW_MAX ? body.slice(0, PREVIEW_MAX) + "…" : body;
}

function Bubble({ t, lang, m, mine, first, last, friend, onReply, onDelete, onBlock, onCopy, onImage }) {
  const [menu, setMenu] = useState(false);
  const f = m.file;
  return (
    <div id={`msg-${m.id}`} className={`row${mine ? " me" : ""}${first ? " first" : ""}${last ? " last" : ""}`}>
      <div className={`msg${m.deleted ? " gone" : ""}`}>
        <div className="actions">
          {!m.deleted && <IconButton className="mini" name="reply" label={t("reply")} onClick={() => onReply(m)} />}
          {m.text && !m.deleted && <IconButton className="mini" name="copy" label={t("copyText")} onClick={() => onCopy(m.text)} />}
          <IconButton className="mini" name="trash" label={t("delete")} onClick={() => setMenu((v) => !v)} />
          {!mine && !friend.blocked && <IconButton className="mini" name="block" label={t("block")} onClick={() => onBlock(friend)} />}
        </div>
        {menu && (
          <div className="pop" role="menu">
            <button onClick={() => { setMenu(false); onDelete(m, "me"); }}>{t("deleteForMe")}</button>
            {mine && <button className="danger" onClick={() => { setMenu(false); onDelete(m, "all"); }}>
              {t("deleteForAll")}</button>}
            <button onClick={() => setMenu(false)}>{t("cancel")}</button>
          </div>
        )}
        {m.reply && (
          <button type="button" className="quote" onClick={() => document.getElementById(`msg-${m.reply.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
            <b>{t("replyingTo")}</b>
            <span className="ellipsis">{previewOf(m.reply)}</span>
          </button>
        )}
        {f?.kind === "image" && !m.deleted && (
          <button type="button" className="imgbtn" onClick={() => onImage(f)} title={f.name}>
            <img src={fileUrl(f.url)} alt={f.name} loading="lazy" decoding="async" />
          </button>
        )}
        {f?.kind === "audio" && !m.deleted && (
          <div className="audio-row">
            <audio controls preload="metadata" src={fileUrl(f.url)} />
            <a className="mini-btn round" href={`${fileUrl(f.url)}&download=1`} download={f.name}
              aria-label={t("download")} title={t("download")}><Icon name="download" /></a>
          </div>
        )}
        {f?.kind === "file" && !m.deleted && <FileCard f={f} t={t} />}
        {m.deleted
          ? <div className="text deleted">{t("deletedMessage")}</div>
          : m.text && <LinkText text={m.text} />}
        {!m.deleted && !m.file && firstUrl(m.text) && <LinkPreview url={firstUrl(m.text)} />}
        <span className="stamp"><time>{formatTime(m.created_at, lang)}</time>
          {mine && (
            <span className={`ticks${m.read ? " read" : ""}`} role="img"
              aria-label={m.read ? t("seen") : t("sent")} title={m.read ? t("seen") : t("sent")}>
              <Icon name={m.read ? "checks" : "check"} />
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

export default function Conversation({
  t, lang, me, friend, messages, connected, typing,
  onToggleConnection, onSend, onSendFile, onTyping, onBack, onToggleInfo, infoOpen, toast,
  onDelete, onBlock, onUnblock,
}) {
  const [text, setText] = useState("");
  const [emojis, setEmojis] = useState(false);
  const [reply, setReply] = useState(null);
  const [recording, setRecording] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [viewer, setViewer] = useState(null);
  const box = useRef(null), input = useRef(null), file = useRef(null), recorder = useRef(null);
  const lastTyping = useRef(0), dragDepth = useRef(0);
  const coarse = matchMedia("(pointer:coarse)").matches;

  useEffect(() => { setText(""); setEmojis(false); setReply(null); }, [friend.id]);
  useEffect(() => { const b = box.current; if (b && (atBottom || messages.at(-1)?.sender === me.id)) b.scrollTop = b.scrollHeight; }, [messages, typing, friend.id]);
  useEffect(() => {
    const i = input.current; if (!i) return;
    i.style.height = "auto"; i.style.height = i.scrollHeight + "px";
  }, [text]);

  const blocked = !!friend.blocked;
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
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream), chunks = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        setRecording(false);
        const type = rec.mimeType || "audio/webm";
        onSendFile(new File(chunks.length ? [new Blob(chunks, { type })] : [], `voice-${Date.now()}.${type.includes("mp4") ? "m4a" : "webm"}`, { type }));
      };
      rec.start(); recorder.current = rec; setRecording(true);
    } catch { toast(t("micDenied")); }
  }

  const onKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !coarse) { e.preventDefault(); if (text.trim()) { e.preventDefault(); sendText(); } }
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

  const status = connected ? t("inConnection") : friend.busy ? t("busy") : friend.status === "active" ? t("active") : t("inactive");

  return (
    <main className="conversation" onDragEnter={onDragEnter} onDragOver={(e) => e.preventDefault()}
      onDragLeave={onDragLeave} onDrop={onDrop}>
      <header className="column head">
        <IconButton className="back" name="back" label={t("back")} onClick={onBack} />
        <button className="who" onClick={onToggleInfo}>
          <Avatar user={friend} online={friend.status === "active"} />
          <span className="grow"><b className="ellipsis">{friend.display_name}</b>
            <span className="ellipsis muted">{typing ? t("typing") : blocked ? t("blocked") : status}</span></span>
        </button>
        <IconButton className={connected ? "hangup" : "callbtn"} name={connected ? "phoneOff" : "phone"}
          label={connected ? t("disconnect") : t("connect")} onClick={onToggleConnection} />
        <IconButton name="panel" label={t("profile")} pressed={infoOpen} onClick={onToggleInfo} />
      </header>

      <div className="messages" ref={box} onScroll={onScroll} role="log">
        {messages.map((m, i) => {
          const prev = messages[i - 1], next = messages[i + 1];
          return (
            <React.Fragment key={m.id}>
              {(!prev || !sameDay(prev.created_at, m.created_at)) &&
                <div className="date">{sameDay(m.created_at, Date.now()) ? t("today") : new Date(m.created_at).toLocaleDateString(lang === "ru" ? "ru-RU" : "fr-FR", { day: "numeric", month: "long" })}</div>}
              <Bubble t={t} m={m} lang={lang} mine={m.sender === me.id} friend={friend}
                first={!prev || prev.sender !== m.sender} last={!next || next.sender !== m.sender}
                onReply={setReply} onBlock={onBlock} onImage={setViewer}
                onCopy={(v) => { navigator.clipboard?.writeText(v).then(() => toast(t("copied"))).catch(() => {}); }}
                onDelete={(msg, scope) => onDelete(msg, scope)} />
            </React.Fragment>
          );
        })}
        {!messages.length && <p className="empty">{t("firstMessage")}</p>}
      </div>
      {!atBottom && <IconButton className="jump" name="down" label="↓" onClick={() => box.current.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" })} />}

      {dragging && <div className="dropzone"><Icon name="clip" /><b>{t("dropHere")}</b></div>}
      {viewer && <Lightbox file={viewer} t={t} onClose={() => setViewer(null)} />}

      <form className="column composer" onSubmit={submit}>
        {blocked ? (
          <div className="banner">
            <span className="grow">{friend.blocked_by_me ? t("blockedNotice") : t("blockedByThem")}</span>
            {friend.blocked_by_me && <button type="button" className="btn" onClick={() => onUnblock(friend)}>{t("unblock")}</button>}
          </div>
        ) : (
          <>
            {reply && (
              <div className="reply-bar">
                <Icon name="reply" />
                <div className="grow"><b>{t("replyingTo")}</b><span className="ellipsis muted">{previewOf({ ...reply, deleted: reply.deleted })}</span></div>
                <IconButton name="close" label={t("cancel")} onClick={() => setReply(null)} />
              </div>
            )}
            {emojis && (
              <div className="emojis">{EMOJIS.map((x) => (
                <button type="button" key={x} onClick={() => { const i = input.current; i.setRangeText(x, i.selectionStart, i.selectionEnd, "end"); setText(i.value); i.focus(); }}>{x}</button>
              ))}</div>
            )}
            <div className="bar">
              <div className="box">
                <IconButton name="clip" label={t("attach")} onClick={() => file.current.click()} />
                <textarea ref={input} rows={1} value={text} placeholder={t("message")} aria-label={t("message")}
                  onChange={onInput} onKeyDown={onKey} onPaste={onPaste} />
                <IconButton name="smile" label={t("emoji")} onClick={() => setEmojis((v) => !v)} />
                <input type="file" hidden ref={file} onChange={(e) => { const f = e.target.files[0]; if (f) sendFiles([f]); e.target.value = ""; }} />
              </div>
              <button className={`icon send${recording ? " rec" : ""}`} aria-label={text.trim() ? t("send") : recording ? t("stopRecord") : t("record")}>
                <Icon name={text.trim() ? "send" : recording ? "stop" : "mic"} />
              </button>
            </div>
          </>
        )}
      </form>
    </main>
  );
}

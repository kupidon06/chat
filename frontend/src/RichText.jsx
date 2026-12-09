import React, { useEffect, useRef, useState } from "react";
import { api, fileUrl } from "./api.js";
import { Icon, formatClock, formatSize } from "./ui.jsx";

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

/** Premier lien d'un texte, sans la ponctuation finale. */
export function firstUrl(text) {
  const match = (text || "").match(URL_RE);
  return match ? match[0].replace(/[.,;:!?)\]]+$/, "") : null;
}

/** Texte avec liens cliquables. */
export function LinkText({ text }) {
  const parts = (text || "").split(/(https?:\/\/[^\s<>"']+)/gi);
  return (
    <div className="text">
      {parts.map((part, i) => (/^https?:\/\//i.test(part)
        ? <a key={i} href={part} target="_blank" rel="noreferrer noopener">{part}</a>
        : <React.Fragment key={i}>{part}</React.Fragment>))}
    </div>
  );
}

/** Texte avec la requête de recherche surlignée. */
export function Highlight({ text, query }) {
  const q = (query || "").trim();
  if (!q) return <LinkText text={text} />;
  const hay = (text || "").toLowerCase();
  const needle = q.toLowerCase();
  const parts = [];
  let from = 0;
  for (;;) {
    const at = hay.indexOf(needle, from);
    if (at < 0) { parts.push(text.slice(from)); break; }
    if (at > from) parts.push(text.slice(from, at));
    parts.push(<mark key={at}>{text.slice(at, at + q.length)}</mark>);
    from = at + q.length;
    if (!needle) break;
  }
  return <div className="text">{parts}</div>;
}

const previewCache = new Map();

/** Carte d'aperçu OpenGraph pour un lien (chargée à la demande, mise en cache). */
export function LinkPreview({ url }) {
  const [data, setData] = useState(() => previewCache.get(url));

  useEffect(() => {
    if (!url) return undefined;
    if (previewCache.has(url)) { setData(previewCache.get(url)); return undefined; }
    let alive = true;
    api(`/link-preview/?url=${encodeURIComponent(url)}`)
      .then((value) => { previewCache.set(url, value); if (alive) setData(value); })
      .catch(() => { previewCache.set(url, { ok: false }); if (alive) setData({ ok: false }); });
    return () => { alive = false; };
  }, [url]);

  if (!data?.ok || (!data.title && !data.description && !data.image)) return null;
  return (
    <a className="preview" href={data.url || url} target="_blank" rel="noreferrer noopener">
      {data.image && (
        <img src={data.image} alt="" loading="lazy"
          onError={(e) => { e.currentTarget.style.display = "none"; }} />
      )}
      <span className="preview-body">
        {data.site && <span className="preview-site">{data.site}</span>}
        {data.title && <b className="preview-title">{data.title}</b>}
        {data.description && <span className="preview-desc">{data.description}</span>}
      </span>
    </a>
  );
}

/** Carte de fichier : ouvrir dans un onglet + télécharger. */
export function FileCard({ f, t }) {
  const base = fileUrl(f.url);
  const ext = (f.name?.includes(".") ? f.name.split(".").pop() : "FILE").toUpperCase().slice(0, 4);
  return (
    <div className="file-card">
      <span className="file-ico"><Icon name="file" /><small>{ext}</small></span>
      <span className="grow file-meta">
        <b className="ellipsis" title={f.name}>{f.name}</b>
        <span className="muted">{formatSize(f.size)}</span>
      </span>
      <a className="mini-btn" href={base} target="_blank" rel="noreferrer noopener">{t("open")}</a>
      <a className="mini-btn round" href={`${base}&download=1`} download={f.name}
        aria-label={t("download")} title={t("download")}><Icon name="download" /></a>
    </div>
  );
}

/** Lecteur audio personnalisé (progression + téléchargement). */
export function AudioPlayer({ f, t }) {
  const audio = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const src = fileUrl(f.url);
  const validDuration = Number.isFinite(duration) && duration > 0;
  const pct = validDuration ? Math.min(100, (time / duration) * 100) : 0;
  const clock = (value) => (Number.isFinite(value) && value >= 0 ? formatClock(value) : "--:--");

  // Safari renvoie parfois Infinity/NaN : on force la résolution des métadonnées.
  const syncDuration = () => {
    const node = audio.current;
    if (!node) return;
    if (Number.isFinite(node.duration) && node.duration > 0) {
      setDuration(node.duration);
      return;
    }
    const onChange = () => {
      if (Number.isFinite(node.duration) && node.duration > 0) {
        setDuration(node.duration);
        try { node.currentTime = 0; } catch { /* ignore */ }
        node.removeEventListener("durationchange", onChange);
      }
    };
    node.addEventListener("durationchange", onChange);
    try { node.currentTime = 1e101; } catch { /* ignore */ }
  };

  const toggle = () => {
    const node = audio.current;
    if (!node) return;
    if (node.paused) node.play().catch(() => {});
    else node.pause();
  };
  const seek = (e) => {
    const node = audio.current;
    if (!node || !validDuration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    node.currentTime = ((e.clientX - rect.left) / rect.width) * duration;
  };

  return (
    <div className="voice">
      <button type="button" className="play" onClick={toggle} aria-label={playing ? "Pause" : "Lecture"}>
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <div className="voice-body">
        <div className="track" onClick={seek} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: pct + "%" }} />
        </div>
        <div className="voice-meta">
          <span>{clock(playing && validDuration ? time : duration)}</span>
        </div>
      </div>
      <audio ref={audio} src={src} preload="metadata"
        onLoadedMetadata={syncDuration}
        onDurationChange={syncDuration}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime || 0)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setTime(0); }} className="sr-audio" />
    </div>
  );
}

/** Visionneuse d'image plein écran (avec téléchargement). */
export function Lightbox({ file, t, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const src = fileUrl(file.url);
  return (
    <div className="lightbox" role="dialog" aria-label={file.name} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lightbox-bar">
        <b className="ellipsis">{file.name}</b>
        <a className="icon" href={`${src}&download=1`} download={file.name} aria-label={t("download")} title={t("download")}>
          <Icon name="download" />
        </a>
        <button className="icon" onClick={onClose} aria-label={t("close")}><Icon name="close" /></button>
      </div>
      <img src={src} alt={file.name} />
    </div>
  );
}

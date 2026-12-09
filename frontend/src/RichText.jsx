import React, { useEffect, useState } from "react";
import { api, fileUrl } from "./api.js";
import { Icon, formatSize } from "./ui.jsx";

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
  return (
    <div className="file-card">
      <span className="file-ico"><Icon name="file" /></span>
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

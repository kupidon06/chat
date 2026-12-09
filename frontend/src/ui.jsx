import React from "react";
import { avatarUrl } from "./api.js";

const PATHS = {
  menu: "M4 6h16M4 12h16M4 18h16",
  search: ["circle:11,11,7", "m20 20-4-4"],
  user: ["circle:12,8,4", "M4 21a8 8 0 0 1 16 0"],
  phone: "M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2",
  phoneOff: "M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2M3 3l18 18",
  panel: ["rect:3,4,18,16,3", "M15 4v16"],
  close: "M6 6l12 12M18 6 6 18",
  clip: "m21 11-8.500 8.500a5 5 0 0 1-7-7L14 4a3.300 3.300 0 0 1 4.700 4.700L10 17.400a1.700 1.700 0 0 1-2.400-2.400L15.500 7",
  smile: ["circle:12,12,9", "M8 14s1.500 2 4 2 4-2 4-2M9 9h.01M15 9h.01"],
  mic: ["rect:9,3,6,11,3", "M5 11a7 7 0 0 0 14 0M12 18v3"],
  stop: "M7 7h10v10H7z",
  send: "M21 3 10 14M21 3l-7 18-4-7-7-4z",
  check: "m5 13 4 4L19 7",
  checks: ["m1 13 4 4L13 6", "M8 13l4 4L20 6"],
  file: "M6 3h8l5 5v13H6zM14 3v5h5",
  back: "M19 12H5m6-6-6 6 6 6",
  moon: "M20 14.5A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z",
  userPlus: ["circle:9,8,4", "M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6"],
  shield: "M12 3 4 6v6c0 5 3.500 8 8 9 4.500-1 8-4 8-9V6z",
  logout: "M9 4H5v16h4M16 8l4 4-4 4M20 12H9",
  globe: ["circle:12,12,9", "M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"],
  at: ["circle:12,12,4", "M16 8v5a3 3 0 0 0 5 0v-1a9 9 0 1 0-4 7.500"],
  info: ["circle:12,12,9", "M12 11v5M12 8h.01"],
  down: "m6 9 6 6 6-6",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14",
  reply: "M10 9V5l-7 7 7 7v-4c5 0 8 1.5 10 5 0-7-3-11-10-11z",
  block: ["circle:12,12,9", "M5.6 5.6l12.8 12.8"],
  more: ["circle:5,12,1", "circle:12,12,1", "circle:19,12,1"],
  camera: ["rect:3,7,18,13,3", "M8 7V5h8v2", "circle:12,13.5,3.5"],
  edit: "M4 20h4L20 8l-4-4L4 16z",
  plus: "M12 5v14M5 12h14",
  download: "M12 4v11m-5-5 5 5 5-5M5 20h14",
  copy: ["rect:9,9,11,11,2", "M5 15V5a2 2 0 0 1 2-2h10"],
  eye: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "circle:12,12,3"],
  eyeOff: "M3 3l18 18M10.6 5.2A9.9 9.9 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.2 6.7A17 17 0 0 0 2 12s3.5 7 10 7c1.7 0 3.3-.5 4.7-1.2",
};

export function Icon({ name }) {
  const spec = [].concat(PATHS[name] || []);
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      {spec.map((p, i) => {
        if (p.startsWith("circle:")) { const [cx, cy, r] = p.slice(7).split(","); return <circle key={i} cx={cx} cy={cy} r={r} />; }
        if (p.startsWith("rect:")) { const [x, y, w, h, rx] = p.slice(5).split(","); return <rect key={i} x={x} y={y} width={w} height={h} rx={rx} />; }
        return <path key={i} d={p} />;
      })}
    </svg>
  );
}

export function IconButton({ name, label, pressed, className = "", ...rest }) {
  return (
    <button type="button" className={`icon ${className}`} aria-label={label} title={label}
      aria-pressed={pressed} {...rest}><Icon name={name} /></button>
  );
}

export function Avatar({ user, size, online }) {
  const src = avatarUrl(user);
  return (
    <span className={`avatar${online ? " online" : ""}${src ? " has-img" : ""}`}
      style={{ background: user.color, ...(size ? { "--size": size + "px" } : {}) }}>
      {src ? <img src={src} alt="" loading="lazy" /> : (user.display_name || user.username || "?")[0].toUpperCase()}
    </span>
  );
}

export const formatTime = (iso, lang) =>
  new Date(iso).toLocaleTimeString(lang === "ru" ? "ru-RU" : "fr-FR", { hour: "2-digit", minute: "2-digit" });

export const formatSize = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB");

export const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

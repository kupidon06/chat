import React, { useEffect, useState } from "react";
import { Avatar, Icon, formatClock } from "./ui.jsx";

export default function CallOverlay({ call, t, audioRef, onAccept, onDecline, onHangup, onMute }) {
  const [tick, setTick] = useState(0);
  const [needsSound, setNeedsSound] = useState(false);
  const active = call?.state === "active";

  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (!active || !audioRef.current) { setNeedsSound(false); return; }
    audioRef.current.play?.().catch(() => setNeedsSound(true));
  }, [active, audioRef]);

  const enableSound = () => {
    audioRef.current?.play?.().then(() => setNeedsSound(false)).catch(() => {});
  };

  if (!call) return null;
  const incoming = call.state === "incoming";
  const seconds = active && call.startedAt ? (Date.now() - call.startedAt) / 1000 : 0;
  const peerName = call.peer?.display_name || call.peer?.name || call.peer?.username || "";
  const audioReady = ["connected", "completed"].includes(call.iceState);

  return (
    <div className="call-screen" role="dialog" aria-label={t("call")}>
      <div className="call-info">
        <Avatar user={call.peer} size={124} />
        <h2>{peerName}</h2>
        <p>{incoming ? t("incomingCall") : active
          ? (audioReady ? formatClock(seconds) : t("connectingAudio"))
          : t("calling")}</p>
      </div>

      <div className="call-buttons">
        {incoming ? (
          <>
            <button type="button" className="callbtn decline" onClick={onDecline}>
              <Icon name="phoneOff" /><span>{t("decline")}</span>
            </button>
            <button type="button" className="callbtn accept" onClick={onAccept}>
              <Icon name="phone" /><span>{t("accept")}</span>
            </button>
          </>
        ) : (
          <>
            <button type="button" className={`callbtn${call.muted ? " muted" : ""}`} onClick={onMute}>
              <Icon name={call.muted ? "micOff" : "mic"} /><span>{call.muted ? t("unmute") : t("mute")}</span>
            </button>
            <button type="button" className={`callbtn${needsSound ? " attention" : ""}`} onClick={enableSound}>
              <Icon name="volume" /><span>{t("sound")}</span>
            </button>
            <button type="button" className="callbtn decline" onClick={onHangup}>
              <Icon name="phoneOff" /><span>{t("hangup")}</span>
            </button>
          </>
        )}
      </div>

    </div>
  );
}

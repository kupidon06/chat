import { useCallback, useRef, useState } from "react";

const ICE_SERVERS = [{
  urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"],
}];

const newId = () => (crypto.randomUUID
  ? crypto.randomUUID()
  : String(Date.now()) + "-" + Math.random().toString(16).slice(2));

/**
 * Appels audio WebRTC : getUserMedia + RTCPeerConnection, signalisation par le WebSocket.
 * Événements entrants : offer, answer, ice, end, decline, busy.
 */
export default function useCall({ socket, toast, t }) {
  const [call, setCall] = useState(null);
  const callRef = useRef(null);
  callRef.current = call;

  const pcRef = useRef(null), localRef = useRef(null), audioRef = useRef(null);
  const pending = useRef([]), timer = useRef(null), started = useRef(0);

  const send = useCallback((obj) => socket.current?.send(obj), [socket]);

  const cleanup = useCallback((notifyAction) => {
    clearTimeout(timer.current);
    const current = callRef.current;
    try { pcRef.current?.close(); } catch { /* ignore */ }
    pcRef.current = null;
    localRef.current?.getTracks().forEach((track) => track.stop());
    localRef.current = null;
    pending.current = [];
    started.current = 0;
    if (notifyAction && current) {
      send({ type: "call", to: current.peer.id, action: notifyAction, call_id: current.id });
    }
    setCall(null);
  }, [send]);

  const makePeer = useCallback((peerId, callId) => {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        send({ type: "call", to: peerId, action: "ice", call_id: callId, candidate: event.candidate });
      }
    };
    pc.ontrack = (event) => {
      if (audioRef.current) {
        audioRef.current.srcObject = event.streams[0];
        audioRef.current.play?.().catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (pcRef.current && pc.connectionState === "failed") {
        cleanup("end");
        toast(t("callFailed"));
      }
    };
    pcRef.current = pc;
    return pc;
  }, [cleanup, send, t, toast]);

  const startCall = useCallback(async (peer) => {
    if (callRef.current || !peer || peer.kind === "group") return;
    if (peer.blocked) { toast(t("err_blocked")); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      toast(t("callUnsupported"));
      return;
    }
    const id = newId();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      localRef.current = stream;
      const pc = makePeer(peer.id, id);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      setCall({ id, peer, state: "outgoing", media: "audio", muted: false });
      send({
        type: "call", to: peer.id, action: "offer", call_id: id, media: "audio",
        sdp: { type: offer.type, sdp: offer.sdp },
      });
      timer.current = setTimeout(() => {
        if (callRef.current?.state === "outgoing") {
          toast(t("callNoAnswer"));
          cleanup("end");
        }
      }, 45000);
    } catch {
      cleanup();
      toast(t("callMicDenied"));
    }
  }, [cleanup, makePeer, send, t, toast]);

  const accept = useCallback(async () => {
    const current = callRef.current;
    if (!current || current.state !== "incoming") return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      localRef.current = stream;
      const pc = makePeer(current.peer.id, current.id);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      await pc.setRemoteDescription(new RTCSessionDescription(current.sdp));
      pending.current.forEach((candidate) => pc.addIceCandidate(candidate).catch(() => {}));
      pending.current = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({
        type: "call", to: current.peer.id, action: "answer", call_id: current.id,
        sdp: { type: answer.type, sdp: answer.sdp },
      });
      started.current = Date.now();
      setCall({ ...current, state: "active", startedAt: Date.now(), sdp: undefined });
    } catch {
      cleanup("end");
      toast(t("callFailed"));
    }
  }, [cleanup, makePeer, send, t, toast]);

  const decline = useCallback(() => {
    const current = callRef.current;
    if (current) send({ type: "call", to: current.peer.id, action: "decline", call_id: current.id });
    cleanup();
  }, [cleanup, send]);

  const hangup = useCallback(() => cleanup("end"), [cleanup]);

  const toggleMute = useCallback(() => {
    const tracks = localRef.current?.getAudioTracks() || [];
    const nextMuted = !callRef.current?.muted;
    tracks.forEach((track) => { track.enabled = !nextMuted; });
    setCall((current) => (current ? { ...current, muted: nextMuted } : current));
  }, []);

  const handleEvent = useCallback(async (event) => {
    const action = event.action;
    const id = event.call_id;

    if (action === "offer") {
      if (callRef.current) {
        send({ type: "call", to: event.from, action: "busy", call_id: id });
        return;
      }
      setCall({
        id, state: "incoming", media: event.media || "audio", muted: false, sdp: event.sdp,
        peer: event.from_user || { id: event.from, display_name: "…" },
      });
      return;
    }

    const current = callRef.current;
    if (!current || current.id !== id) return;

    if (action === "answer") {
      try {
        await pcRef.current?.setRemoteDescription(new RTCSessionDescription(event.sdp));
        pending.current.forEach((candidate) => pcRef.current?.addIceCandidate(candidate).catch(() => {}));
        pending.current = [];
        clearTimeout(timer.current);
        started.current = Date.now();
        setCall({ ...current, state: "active", startedAt: Date.now() });
      } catch {
        cleanup("end");
        toast(t("callFailed"));
      }
    } else if (action === "ice") {
      if (!event.candidate) return;
      const pc = pcRef.current;
      if (pc?.remoteDescription) pc.addIceCandidate(event.candidate).catch(() => {});
      else pending.current.push(event.candidate);
    } else if (action === "end") {
      cleanup();
      toast(t("callEnded"));
    } else if (action === "decline") {
      cleanup();
      toast(t("callDeclined"));
    } else if (action === "busy") {
      cleanup();
      toast(t("callBusy"));
    }
  }, [cleanup, send, t, toast]);

  return { call, audioRef, startCall, accept, decline, hangup, toggleMute, handleEvent };
}

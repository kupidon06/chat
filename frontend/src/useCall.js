import { useCallback, useRef, useState } from "react";

const ICE_SERVERS = [{
  urls: [
    "stun:stun.l.google.com:19302",
    "stun:stun1.l.google.com:19302",
    "stun:stun.cloudflare.com:3478",
  ],
}];

// TURN : indispensable quand l'UDP/STUN est bloqué (4G, entreprise, NAT strict).
// Priorité aux variables de build, sinon relais public Open Relay (Metered).
const TURN_URL = import.meta.env?.VITE_TURN_URL;
if (TURN_URL) {
  const urls = TURN_URL.split(",").map((value) => value.trim()).filter(Boolean);
  if (urls.length) {
    ICE_SERVERS.push({
      urls,
      username: import.meta.env.VITE_TURN_USER,
      credential: import.meta.env.VITE_TURN_PASS,
    });
  }
}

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
  const pending = useRef([]), candidates = useRef(new Map()), timer = useRef(null), started = useRef(0);

  const send = useCallback((obj) => socket.current?.send(obj), [socket]);

  const cleanup = useCallback((notifyAction) => {
    clearTimeout(timer.current);
    const current = callRef.current;
    try { pcRef.current?.close(); } catch { /* ignore */ }
    pcRef.current = null;
    localRef.current?.getTracks().forEach((track) => track.stop());
    localRef.current = null;
    pending.current = [];
    candidates.current.clear();
    started.current = 0;
    if (notifyAction && current) {
      send({ type: "call", to: current.peer.id, action: notifyAction, call_id: current.id });
    }
    setCall(null);
  }, [send]);

  const queueCandidate = (callId, candidate) => {
    const list = candidates.current.get(callId) || [];
    list.push(candidate);
    candidates.current.set(callId, list);
  };
  const flushCandidates = (callId, pc) => {
    const list = candidates.current.get(callId) || [];
    list.forEach((candidate) => pc.addIceCandidate(candidate).catch(() => {}));
    candidates.current.delete(callId);
  };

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
    const onState = () => {
      if (pcRef.current !== pc) return;
      const iceState = pc.iceConnectionState;
      setCall((current) => (current && current.id === callId ? { ...current, iceState } : current));
      if (iceState === "failed" || pc.connectionState === "failed") {
        cleanup("end");
        toast(t("callNetwork"));
      }
    };
    pc.onconnectionstatechange = onState;
    pc.oniceconnectionstatechange = onState;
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
      setCall({ id, peer, state: "outgoing", media: "audio", muted: false, iceState: "new" });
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
      flushCandidates(current.id, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({
        type: "call", to: current.peer.id, action: "answer", call_id: current.id,
        sdp: { type: answer.type, sdp: answer.sdp },
      });
      started.current = Date.now();
      setCall({ ...current, state: "active", startedAt: Date.now(), sdp: undefined, iceState: pc.iceConnectionState });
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
        id, state: "incoming", media: event.media || "audio", muted: false, sdp: event.sdp, iceState: "new",
        peer: event.from_user || { id: event.from, display_name: "…" },
      });
      return;
    }

    // Les candidats ICE peuvent arriver avant l'acceptation : on les met en file par appel.
    if (action === "ice") {
      if (!event.candidate) return;
      const pc = pcRef.current;
      if (pc?.remoteDescription && callRef.current?.id === id) {
        pc.addIceCandidate(event.candidate).catch(() => {});
      } else {
        queueCandidate(id, event.candidate);
      }
      return;
    }

    const current = callRef.current;
    if (!current || current.id !== id) return;

    if (action === "answer") {
      try {
        await pcRef.current?.setRemoteDescription(new RTCSessionDescription(event.sdp));
        pending.current.forEach((candidate) => pcRef.current?.addIceCandidate(candidate).catch(() => {}));
        pending.current = [];
        flushCandidates(current.id, pcRef.current);
        clearTimeout(timer.current);
        started.current = Date.now();
        setCall({ ...current, state: "active", startedAt: Date.now(), iceState: pcRef.current?.iceConnectionState });
      } catch {
        cleanup("end");
        toast(t("callFailed"));
      }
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

const KEY = "token";
export const getToken = () => localStorage.getItem(KEY);
export const setToken = (t) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));
const withToken = (url) => `${url}${url.includes("?") ? "&" : "?"}token=${getToken()}`;
export const fileUrl = (url) => withToken(url);
export const avatarUrl = (user) => (user?.avatar ? withToken(user.avatar) : null);

export async function api(path, { method = "GET", body, form } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Token ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(`/api${path}`, { method, headers, body: payload });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail || Object.values(data).flat().join(" ") || `Erreur ${res.status}`;
    throw Object.assign(new Error(detail), { code: data.code, status: res.status });
  }
  return data;
}

/** Ouvre le WebSocket temps réel ; se reconnecte automatiquement tant que `stopped()` est faux. */
export function openSocket(onEvent, stopped) {
  let ws, timer, closedByUs = false;
  const connect = () => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${location.host}/ws/?token=${encodeURIComponent(getToken() || "")}`);
    ws.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch { /* ignore */ } };
    ws.onopen = () => onEvent({ event: "socket", open: true });
    ws.onclose = () => {
      onEvent({ event: "socket", open: false });
      if (!closedByUs && !stopped()) timer = setTimeout(connect, 2000);
    };
  };
  connect();
  return {
    send: (obj) => ws?.readyState === 1 && ws.send(JSON.stringify(obj)),
    close: () => { closedByUs = true; clearTimeout(timer); ws?.close(); },
  };
}

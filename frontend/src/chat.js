/** Helpers communs aux conversations directes et aux groupes. */
export const keyOf = (chat) => (chat?.kind === "group" ? "g" + chat.id : "u" + chat?.id);
export const isGroup = (chat) => chat?.kind === "group";
export const chatName = (chat) => (isGroup(chat) ? chat.name : chat?.display_name || chat?.username || "");
export const chatWhen = (chat) => chat?.last_message?.created_at || chat?.created_at || "";

export function sortChats(list) {
  return [...list].sort((a, b) => (chatWhen(a) < chatWhen(b) ? 1 : chatWhen(a) > chatWhen(b) ? -1 : 0));
}

export function chatPreview(chat, me, t) {
  const m = chat?.last_message;
  if (!m) return isGroup(chat) ? t("groupCreated") : "";
  if (m.deleted) return t("deletedMessage");
  const body = m.file ? m.file.name : m.text || "";
  if (m.sender === me?.id) return `${t("you")} : ${body}`;
  if (isGroup(chat) && m.sender_name) return `${m.sender_name} : ${body}`;
  return body;
}

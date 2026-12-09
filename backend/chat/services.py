"""Logique métier : statuts, connexions, messages, blocages et diffusion temps réel."""
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .models import Block, Connection, Friendship, Message, User
from .serializers import ConnectionSerializer, MessageSerializer, UserSerializer

IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}


class ServiceError(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


# ---- diffusion -------------------------------------------------------------
def notify(user_ids, payload):
    layer = get_channel_layer()
    for uid in set(user_ids):
        async_to_sync(layer.group_send)(f"user_{uid}", {"type": "push", "payload": payload})


def broadcast_presence(user):
    watchers = set(Friendship.objects.filter(friend=user).values_list("owner_id", flat=True))
    watchers.add(user.pk)
    real = UserSerializer(user).data
    notify([user.pk], {"event": "presence", "user": real})
    others = watchers - {user.pk}
    if others:
        public = real if user.show_activity else {**real, "status": "inactive", "busy": False}
        notify(others, {"event": "presence", "user": public})


def mark_online(user_id):
    """Connexion WebSocket ouverte : l'utilisateur devient « en ligne » s'il affiche son activité."""
    user = User.objects.filter(pk=user_id).first()
    if user is None or not user.is_active or not user.show_activity:
        return
    if user.status != User.Status.ACTIVE:
        set_status(user, User.Status.ACTIVE)


def mark_offline(user_id):
    """Dernière connexion WebSocket fermée : l'utilisateur repasse hors ligne."""
    user = User.objects.filter(pk=user_id).first()
    if user is not None and user.status != User.Status.INACTIVE:
        set_status(user, User.Status.INACTIVE)


# ---- connexions --------------------------------------------------------------
def open_connection_of(user_id):
    return (Connection.objects.filter(is_open=True)
            .filter(Q(caller_id=user_id) | Q(callee_id=user_id)).first())


def is_busy(user_id):
    return open_connection_of(user_id) is not None


def request_connection(caller, callee_id):
    """Établit la connexion si l'appelé est un ami actif et libre (et l'appelant aussi)."""
    with transaction.atomic():
        locked = {u.pk: u for u in User.objects.select_for_update().filter(pk__in=[caller.pk, callee_id]).order_by("pk")}
        callee = locked.get(callee_id)
        if callee is None or callee.pk == caller.pk or not callee.is_active:
            raise ServiceError("not_found", "Utilisateur introuvable.", 404)
        caller = locked[caller.pk]
        if not Friendship.objects.filter(owner=caller, friend=callee).exists():
            raise ServiceError("not_friend", "Cet utilisateur n'est pas dans votre liste d'amis.", 400)
        if caller.status != User.Status.ACTIVE:
            raise ServiceError("caller_inactive", "Passez en statut actif pour appeler.", 409)
        if callee.status != User.Status.ACTIVE:
            raise ServiceError("callee_inactive", "Votre ami est inactif.", 409)
        if is_busy(caller.pk):
            raise ServiceError("caller_busy", "Vous avez déjà une connexion ouverte.", 409)
        if is_busy(callee.pk):
            raise ServiceError("callee_busy", "Votre ami est occupé.", 409)
        conn = Connection.objects.create(caller=caller, callee=callee)
    _publish_connection(conn, "opened")
    return conn


def _publish_connection(conn, state):
    notify([conn.caller_id, conn.callee_id],
           {"event": "connection", "state": state, "connection": ConnectionSerializer(conn).data})
    for user in (conn.caller, conn.callee):
        broadcast_presence(user)


def close_connection(user, connection_id=None):
    qs = Connection.objects.filter(is_open=True).filter(Q(caller=user) | Q(callee=user))
    if connection_id is not None:
        qs = qs.filter(pk=connection_id)
    conn = qs.first()
    if conn is None:
        raise ServiceError("not_found", "Aucune connexion ouverte.", 404)
    conn.is_open, conn.ended_at = False, timezone.now()
    conn.save(update_fields=["is_open", "ended_at"])
    _publish_connection(conn, "closed")
    return conn


# ---- statut ------------------------------------------------------------------
def set_status(user, status):
    if status not in User.Status.values:
        raise ServiceError("bad_status", "Statut inconnu.", 400)
    if status == User.Status.INACTIVE and is_busy(user.pk):
        close_connection(user)
    user.status = status
    user.save(update_fields=["status"])
    broadcast_presence(user)
    return user


# ---- blocages ----------------------------------------------------------------
def blocked_by(user_id, other_id):
    """Vrai si l'un des deux utilisateurs a bloqué l'autre."""
    return Block.objects.filter(
        Q(blocker_id=user_id, blocked_id=other_id) | Q(blocker_id=other_id, blocked_id=user_id)
    ).exists()


def block_user(user, target_id):
    if user.pk == target_id:
        raise ServiceError("self", "Impossible de se bloquer soi-même.", 400)
    target = User.objects.filter(pk=target_id).first()
    if target is None:
        raise ServiceError("not_found", "Utilisateur introuvable.", 404)
    Block.objects.get_or_create(blocker=user, blocked=target)
    conn = open_connection_of(user.pk)
    if conn and conn.other(user.pk) == target_id:
        close_connection(user, conn.pk)
    notify([user.pk, target_id], {"event": "blocked", "by": user.pk, "user": target_id})
    return target


def unblock_user(user, target_id):
    deleted, _ = Block.objects.filter(blocker=user, blocked_id=target_id).delete()
    if not deleted:
        raise ServiceError("not_found", "Cet utilisateur n'est pas bloqué.", 404)
    notify([user.pk, target_id], {"event": "unblocked", "by": user.pk, "user": target_id})


# ---- messages ----------------------------------------------------------------
def create_message(sender, recipient_id, text="", upload=None, reply_to_id=None):
    text = (text or "").strip()
    if not text and upload is None:
        raise ServiceError("empty", "Message vide.", 400)
    if upload is not None and upload.size > settings.MAX_UPLOAD_BYTES:
        raise ServiceError("too_large", "Fichier trop volumineux (25 Mo maximum).", 413)
    if recipient_id == sender.pk:
        raise ServiceError("self", "Impossible de s'écrire à soi-même.", 400)
    recipient = User.objects.filter(pk=recipient_id, is_active=True).first()
    if recipient is None:
        raise ServiceError("not_found", "Utilisateur introuvable.", 404)
    if blocked_by(sender.pk, recipient_id):
        raise ServiceError("blocked", "Impossible d'envoyer un message à cet utilisateur.", 403)

    reply_to = None
    if reply_to_id:
        reply_to = Message.objects.filter(pk=reply_to_id).first()
        if reply_to is None or not reply_to.is_between(sender.pk, recipient_id):
            raise ServiceError("bad_reply", "Message cité introuvable.", 400)

    conn = open_connection_of(sender.pk)
    if conn is not None and conn.other(sender.pk) != recipient_id:
        conn = None

    msg = Message(connection=conn, sender=sender, recipient=recipient, text=text, reply_to=reply_to)
    if upload is not None:
        ctype = (upload.content_type or "").lower()
        msg.file_kind = (Message.Kind.IMAGE if ctype in IMAGE_TYPES
                         else Message.Kind.AUDIO if ctype.startswith("audio/") else Message.Kind.FILE)
        msg.file_name, msg.file_size = upload.name[:255], upload.size
        msg.file.save(upload.name, upload, save=False)
    msg.save()
    notify([sender.pk, recipient_id], {"event": "message", "message": MessageSerializer(msg).data})
    return msg


def delete_message(user, message_id, scope="me"):
    msg = Message.objects.filter(pk=message_id).first()
    if msg is None or user.pk not in (msg.sender_id, msg.recipient_id):
        raise ServiceError("not_found", "Message introuvable.", 404)
    if scope == "all":
        if msg.sender_id != user.pk:
            raise ServiceError("forbidden", "Seul l'auteur peut supprimer pour tout le monde.", 403)
        msg.deleted_for_all = True
        msg.deleted_at = timezone.now()
        msg.save(update_fields=["deleted_for_all", "deleted_at"])
    else:
        if user.pk == msg.sender_id:
            msg.deleted_for_sender = True
        else:
            msg.deleted_for_recipient = True
        msg.save(update_fields=["deleted_for_sender", "deleted_for_recipient"])
    notify([msg.sender_id, msg.recipient_id],
           {"event": "message_deleted", "id": msg.pk, "by": user.pk, "scope": scope,
            "sender": msg.sender_id, "recipient": msg.recipient_id,
            "deleted_for_all": msg.deleted_for_all})
    return msg


def mark_read(user_id, peer_id):
    """Le destinataire a ouvert la conversation : ses messages reçus passent en « vu »."""
    ids = list(Message.objects.filter(sender_id=peer_id, recipient_id=user_id,
                                      read_at__isnull=True, deleted_for_recipient=False)
               .values_list("id", flat=True))
    if not ids:
        return []
    Message.objects.filter(id__in=ids).update(read_at=timezone.now())
    notify([peer_id], {"event": "messages_read", "by": user_id, "ids": ids})
    return ids


def history(user_id, peer_id, limit=500):
    qs = (Message.objects.filter(
        Q(sender_id=user_id, recipient_id=peer_id) | Q(sender_id=peer_id, recipient_id=user_id))
        .select_related("reply_to")
        .exclude(Q(sender_id=user_id, deleted_for_sender=True)
                 | Q(recipient_id=user_id, deleted_for_recipient=True)))
    return list(qs.order_by("-created_at", "-id")[:limit])[::-1]


def chats(user):
    """Toutes les conversations : amis + personnes avec qui on a déjà échangé."""
    friend_ids = dict(Friendship.objects.filter(owner=user).values_list("friend_id", "pk"))
    rows = (Message.objects.filter(Q(sender=user) | Q(recipient=user))
            .values_list("sender_id", "recipient_id"))
    peer_ids = {r[0] if r[1] == user.pk else r[1] for r in rows}
    peers = {u.pk: u for u in User.objects.filter(pk__in=peer_ids | set(friend_ids), is_active=True)}

    blocked_by_me = {b.blocked_id for b in Block.objects.filter(blocker=user)}
    blocked = blocked_by_me | {b.blocker_id for b in Block.objects.filter(blocked=user)}

    out = []
    for uid, peer in peers.items():
        last = history(user.pk, uid, limit=1)
        item = UserSerializer(peer, context={"viewer": user}).data
        item.update({
            "is_friend": uid in friend_ids,
            "blocked": uid in blocked,
            "blocked_by_me": uid in blocked_by_me,
            "last_message": MessageSerializer(last[0]).data if last else None,
        })
        out.append(item)
    out.sort(key=lambda it: (it["last_message"] or {}).get("created_at") or "", reverse=True)
    return out

"""Logique métier : statuts, connexions, messages, blocages et diffusion temps réel."""
import os
import subprocess
import tempfile

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .models import (Block, Connection, Friendship, Group, GroupMember, GroupMessage,
                     Message, User)
from .serializers import (ConnectionSerializer, GroupMessageSerializer, MessageSerializer,
                          UserSerializer)

try:
    import imageio_ffmpeg

    FFMPEG_BIN = imageio_ffmpeg.get_ffmpeg_exe()
except Exception:  # binaire système en secours
    FFMPEG_BIN = "ffmpeg"

IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
# Formats audio déjà lus partout (iOS inclus) : pas besoin de reconvertir.
NATIVE_AUDIO_EXT = {".m4a", ".mp4", ".aac", ".mp3"}
NATIVE_AUDIO_TYPES = {"audio/mp4", "audio/x-m4a", "audio/aac", "audio/mpeg"}


class ServiceError(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def _ffmpeg_to_m4a(source_path):
    """Convertit un fichier audio en M4A/AAC. Retourne les octets ou None en cas d'échec."""
    target_path = source_path + ".m4a"
    try:
        result = subprocess.run(
            [FFMPEG_BIN, "-y", "-i", source_path, "-vn", "-c:a", "aac", "-b:a", "96k",
             "-movflags", "+faststart", target_path],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120,
        )
        if result.returncode != 0 or not os.path.exists(target_path):
            return None
        with open(target_path, "rb") as handle:
            return handle.read()
    except (OSError, subprocess.SubprocessError):
        return None


def audio_needs_conversion(name, content_type):
    extension = os.path.splitext(name or "")[1].lower()
    return extension not in NATIVE_AUDIO_EXT and (content_type or "").lower() not in NATIVE_AUDIO_TYPES


def transcode_upload(upload):
    """Retourne (nom, ContentFile, taille) en M4A, ou None si conversion inutile/impossible."""
    if not audio_needs_conversion(upload.name, upload.content_type):
        return None
    extension = os.path.splitext(upload.name or "")[1].lower() or ".bin"
    try:
        with tempfile.TemporaryDirectory() as folder:
            source = os.path.join(folder, "input" + extension)
            with open(source, "wb") as handle:
                for chunk in upload.chunks():
                    handle.write(chunk)
            data = _ffmpeg_to_m4a(source)
    finally:
        try:
            upload.seek(0)
        except (AttributeError, OSError):
            pass
    if not data:
        return None
    base = os.path.splitext(upload.name or "voice")[0][:240] or "voice"
    name = base + ".m4a"
    return name, ContentFile(data), len(data)


def transcode_field(field):
    """Convertit un FieldFile existant en M4A. Retourne un ContentFile ou None."""
    if not field or not audio_needs_conversion(field.name, ""):
        return None
    if field.name.lower().endswith(".m4a"):
        return None
    try:
        with tempfile.TemporaryDirectory() as folder:
            source = os.path.join(folder, "input" + (os.path.splitext(field.name)[1].lower() or ".bin"))
            with field.open("rb") as handle, open(source, "wb") as target:
                for chunk in iter(lambda: handle.read(65536), b""):
                    target.write(chunk)
            data = _ffmpeg_to_m4a(source)
    except (OSError, ValueError):
        return None
    return ContentFile(data) if data else None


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
        converted = transcode_upload(upload) if msg.file_kind == Message.Kind.AUDIO else None
        if converted:
            name, content, size = converted
            msg.file_name, msg.file_size = name[:255], size
            msg.file.save(name, content, save=False)
        else:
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


# ---- groupes ----------------------------------------------------------------
GROUP_COLORS = ["#5b6ee1", "#b93d64", "#1f7f74", "#a35718", "#7b4fb3", "#2e7d32", "#c2571a"]
MAX_GROUP_MEMBERS = 50


def group_member_ids(group):
    return set(group.memberships.values_list("user_id", flat=True))


def is_group_member(user_id, group_id):
    return GroupMember.objects.filter(group_id=group_id, user_id=user_id).exists()


def _group_last_message(user, group):
    last = group_history(user, group, limit=1)
    return GroupMessageSerializer(last[0]).data if last else None


def group_payload(group, viewer):
    members = [UserSerializer(u, context={"viewer": viewer}).data for u in group.members.all()]
    return {
        "kind": "group",
        "id": group.pk,
        "name": group.name,
        "color": group.color,
        "owner": group.owner_id,
        "members": members,
        "member_count": len(members),
        "last_message": _group_last_message(viewer, group),
        "created_at": group.created_at.isoformat(),
    }


def groups_for_user(user):
    groups = (Group.objects.filter(memberships__user=user)
              .select_related("owner").prefetch_related("members").distinct())
    return [group_payload(g, user) for g in groups]


def create_group(owner, name, member_ids=None):
    name = (name or "").strip()[:80]
    if not name:
        raise ServiceError("group_name", "Le nom du groupe est requis.", 400)
    ids = set()
    for value in member_ids or []:
        try:
            ids.add(int(value))
        except (ValueError, TypeError):
            continue
    ids.discard(owner.pk)
    users = list(User.objects.filter(pk__in=ids, is_active=True))
    if len(users) + 1 > MAX_GROUP_MEMBERS:
        raise ServiceError("group_full", "Trop de membres (50 maximum).", 400)
    with transaction.atomic():
        group = Group.objects.create(
            name=name, owner=owner,
            color=GROUP_COLORS[len(name) % len(GROUP_COLORS)],
        )
        GroupMember.objects.bulk_create(
            [GroupMember(group=group, user=u) for u in [owner, *users]])
    payload = group_payload(group, owner)
    notify([owner.pk, *[u.pk for u in users]], {"event": "group_new", "group": payload})
    return group


def rename_group(user, group, name):
    if group.owner_id != user.pk:
        raise ServiceError("forbidden", "Seul le créateur peut renommer le groupe.", 403)
    name = (name or "").strip()[:80]
    if not name:
        raise ServiceError("group_name", "Le nom du groupe est requis.", 400)
    group.name = name
    group.save(update_fields=["name"])
    _notify_group(group, user, "group_updated")
    return group


def add_group_members(user, group, member_ids):
    if not is_group_member(user.pk, group.pk):
        raise ServiceError("not_found", "Groupe introuvable.", 404)
    ids = set()
    for value in member_ids or []:
        try:
            ids.add(int(value))
        except (ValueError, TypeError):
            continue
    existing = group_member_ids(group)
    ids -= existing
    if not ids:
        return group
    if len(existing) + len(ids) > MAX_GROUP_MEMBERS:
        raise ServiceError("group_full", "Trop de membres (50 maximum).", 400)
    users = list(User.objects.filter(pk__in=ids, is_active=True))
    GroupMember.objects.bulk_create([GroupMember(group=group, user=u) for u in users])
    _notify_group(group, user, "group_updated")
    notify([u.pk for u in users], {"event": "group_new", "group": group_payload(group, user)})
    return group


def remove_group_member(user, group, target_id):
    if not is_group_member(user.pk, group.pk):
        raise ServiceError("not_found", "Groupe introuvable.", 404)
    if target_id != user.pk and group.owner_id != user.pk:
        raise ServiceError("forbidden", "Seul le créateur peut retirer un membre.", 403)
    if not is_group_member(target_id, group.pk):
        raise ServiceError("not_found", "Membre introuvable.", 404)
    GroupMember.objects.filter(group_id=group.pk, user_id=target_id).delete()
    notify([target_id], {"event": "group_removed", "group": group.pk})
    remaining = group_member_ids(group)
    if not remaining:
        group.delete()
        return None
    if group.owner_id == target_id:
        new_owner = GroupMember.objects.filter(group_id=group.pk).order_by("joined_at").first()
        if new_owner:
            group.owner_id = new_owner.user_id
            group.save(update_fields=["owner"])
    _notify_group(group, user, "group_updated")
    return group


def _notify_group(group, viewer, event):
    member_ids = group_member_ids(group)
    for uid in member_ids:
        member = User.objects.filter(pk=uid).first()
        if member is None:
            continue
        notify([uid], {"event": event, "group": group_payload(group, member)})


def create_group_message(sender, group_id, text="", upload=None, reply_to_id=None):
    group = Group.objects.filter(pk=group_id).first()
    if group is None or not is_group_member(sender.pk, group.pk):
        raise ServiceError("not_found", "Groupe introuvable.", 404)
    text = (text or "").strip()
    if not text and upload is None:
        raise ServiceError("empty", "Message vide.", 400)
    if upload is not None and upload.size > settings.MAX_UPLOAD_BYTES:
        raise ServiceError("too_large", "Fichier trop volumineux (25 Mo maximum).", 413)
    reply_to = None
    if reply_to_id:
        reply_to = GroupMessage.objects.filter(pk=reply_to_id, group=group).first()
        if reply_to is None:
            raise ServiceError("bad_reply", "Message cité introuvable.", 400)
    msg = GroupMessage(group=group, sender=sender, text=text, reply_to=reply_to)
    if upload is not None:
        ctype = (upload.content_type or "").lower()
        msg.file_kind = (Message.Kind.IMAGE if ctype in IMAGE_TYPES
                         else Message.Kind.AUDIO if ctype.startswith("audio/") else Message.Kind.FILE)
        converted = transcode_upload(upload) if msg.file_kind == Message.Kind.AUDIO else None
        if converted:
            name, content, size = converted
            msg.file_name, msg.file_size = name[:255], size
            msg.file.save(name, content, save=False)
        else:
            msg.file_name, msg.file_size = upload.name[:255], upload.size
            msg.file.save(upload.name, upload, save=False)
    msg.save()
    notify(group_member_ids(group),
           {"event": "group_message", "group": group.pk,
            "message": GroupMessageSerializer(msg).data})
    return msg


def delete_group_message(user, group_id, message_id, scope="me"):
    msg = GroupMessage.objects.filter(pk=message_id, group_id=group_id).first()
    if msg is None or not is_group_member(user.pk, group_id):
        raise ServiceError("not_found", "Message introuvable.", 404)
    if scope == "all":
        if msg.sender_id != user.pk:
            raise ServiceError("forbidden", "Seul l'auteur peut supprimer pour tout le monde.", 403)
        msg.deleted_for_all = True
        msg.deleted_at = timezone.now()
        msg.save(update_fields=["deleted_for_all", "deleted_at"])
    else:
        msg.hidden_for.add(user)
    notify(group_member_ids(Group.objects.get(pk=group_id)),
           {"event": "group_message_deleted", "group": group_id, "id": msg.pk, "by": user.pk,
            "scope": scope, "deleted_for_all": msg.deleted_for_all})
    return msg


def group_history(user, group, limit=500):
    qs = (group.messages.exclude(hidden_for=user)
          .select_related("reply_to", "reply_to__sender", "sender"))
    return list(qs.order_by("-created_at", "-id")[:limit])[::-1]

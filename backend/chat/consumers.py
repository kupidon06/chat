import os
from urllib.parse import parse_qs

import redis.asyncio as aioredis
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.db.models import Q
from rest_framework.authtoken.models import Token

from . import services


@database_sync_to_async
def user_from_token(key):
    try:
        return Token.objects.select_related("user").get(key=key, user__is_active=True).user
    except Token.DoesNotExist:
        return None


mark_online = database_sync_to_async(services.mark_online)
mark_offline = database_sync_to_async(services.mark_offline)


async def presence_delta(user_id, delta):
    """Compte les sockets ouverts par utilisateur (plusieurs onglets). None si Redis indisponible."""
    url = os.environ.get("REDIS_URL")
    if not url:
        return None
    client = aioredis.from_url(url)
    try:
        key = f"presence:sockets:{user_id}"
        value = await (client.incr(key) if delta > 0 else client.decr(key))
        if value <= 0:
            await client.delete(key)
            value = 0
        return int(value)
    except Exception:
        return None
    finally:
        try:
            await client.aclose()
        except Exception:
            pass


CALL_ACTIONS = {"offer", "answer", "ice", "end", "decline", "busy"}


@database_sync_to_async
def can_call(caller_id, callee_id):
    from .models import Block, User
    if not User.objects.filter(pk=callee_id, is_active=True).exists():
        return False
    return not Block.objects.filter(
        Q(blocker_id=caller_id, blocked_id=callee_id) | Q(blocker_id=callee_id, blocked_id=caller_id)
    ).exists()


@database_sync_to_async
def call_user_payload(user_id):
    from .models import User
    user = User.objects.filter(pk=user_id).first()
    if user is None:
        return None
    return {
        "id": user.pk, "username": user.username, "display_name": user.display_name,
        "color": user.color, "status": user.status,
        "avatar": f"/api/users/{user.pk}/avatar/" if user.avatar else None,
    }


@database_sync_to_async
def group_member_ids(group_id):
    from .models import GroupMember
    return list(GroupMember.objects.filter(group_id=group_id).values_list("user_id", flat=True))


class ChatConsumer(AsyncJsonWebsocketConsumer):
    """Un socket par onglet ; chaque utilisateur écoute le groupe `user_<id>`."""

    async def connect(self):
        key = parse_qs(self.scope["query_string"].decode()).get("token", [""])[0]
        self.user = await user_from_token(key)
        if self.user is None:
            await self.close(code=4401)
            return
        self.group = f"user_{self.user.pk}"
        await self.channel_layer.group_add(self.group, self.channel_name)
        await self.accept()
        count = await presence_delta(self.user.pk, 1)
        if count is None or count >= 1:
            await mark_online(self.user.pk)

    async def disconnect(self, code):
        if getattr(self, "group", None):
            await self.channel_layer.group_discard(self.group, self.channel_name)
        if getattr(self, "user", None):
            count = await presence_delta(self.user.pk, -1)
            if count in (0, None):
                await mark_offline(self.user.pk)

    async def receive_json(self, content, **kwargs):
        kind = content.get("type")
        if kind == "typing":
            if content.get("group"):
                try:
                    gid = int(content["group"])
                except (ValueError, TypeError):
                    return
                member_ids = await group_member_ids(gid)
                if self.user.pk not in member_ids:
                    return
                for uid in member_ids:
                    if uid != self.user.pk:
                        await self.channel_layer.group_send(
                            f"user_{uid}", {"type": "push",
                                            "payload": {"event": "typing", "from": self.user.pk,
                                                        "group": gid}})
                return
            try:
                target = int(content.get("to") or 0)
            except (ValueError, TypeError):
                return
            if target:
                await self.channel_layer.group_send(
                    f"user_{target}", {"type": "push",
                                       "payload": {"event": "typing", "from": self.user.pk}})
        elif kind == "call":
            action = content.get("action")
            if action not in CALL_ACTIONS:
                return
            try:
                target = int(content.get("to") or 0)
            except (ValueError, TypeError):
                return
            if not target or target == self.user.pk:
                return
            if not await can_call(self.user.pk, target):
                return
            info = await call_user_payload(self.user.pk)
            await self.channel_layer.group_send(
                f"user_{target}", {"type": "push", "payload": {
                    "event": "call", "action": action,
                    "call_id": str(content.get("call_id") or "")[:64],
                    "media": content.get("media") or "audio",
                    "sdp": content.get("sdp"),
                    "candidate": content.get("candidate"),
                    "from": self.user.pk, "from_user": info,
                }})
        elif kind == "ping":
            await self.send_json({"event": "pong"})

    async def push(self, event):
        await self.send_json(event["payload"])

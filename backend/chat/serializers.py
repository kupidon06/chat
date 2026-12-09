from django.db.models import Q
from rest_framework import serializers

from .models import Block, Connection, GroupMessage, Message, User


def busy_ids_for(user_ids):
    rows = (Connection.objects.filter(is_open=True)
            .filter(Q(caller__in=user_ids) | Q(callee__in=user_ids))
            .values_list("caller_id", "callee_id"))
    return {uid for row in rows for uid in row}


def blocked_ids_for(user_id):
    rows = (Block.objects.filter(Q(blocker_id=user_id) | Q(blocked_id=user_id))
            .values_list("blocker_id", "blocked_id"))
    return {row[0] if row[1] == user_id else row[1] for row in rows}


class UserSerializer(serializers.ModelSerializer):
    display_name = serializers.ReadOnlyField()
    busy = serializers.SerializerMethodField()
    avatar = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "username", "display_name", "first_name", "bio", "color", "status", "busy",
                  "avatar", "show_activity", "is_staff"]

    def get_busy(self, obj):
        ids = self.context.get("busy_ids")
        if ids is None:
            ids = busy_ids_for([obj.pk])
        return obj.pk in ids

    def get_avatar(self, obj):
        return f"/api/users/{obj.pk}/avatar/" if obj.avatar else None

    def to_representation(self, obj):
        data = super().to_representation(obj)
        viewer = self.context.get("viewer")
        # Si l'utilisateur masque son activité, les autres le voient hors ligne.
        if viewer is not None and viewer.pk != obj.pk and not obj.show_activity:
            data["status"] = "inactive"
            data["busy"] = False
        return data


class ConnectionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Connection
        fields = ["id", "caller", "callee", "started_at", "ended_at", "is_open"]


class MessageSerializer(serializers.ModelSerializer):
    sender = serializers.IntegerField(source="sender_id")
    recipient = serializers.IntegerField(source="recipient_id")
    file = serializers.SerializerMethodField()
    text = serializers.SerializerMethodField()
    reply = serializers.SerializerMethodField()
    deleted = serializers.SerializerMethodField()
    read = serializers.SerializerMethodField()

    class Meta:
        model = Message
        fields = ["id", "sender", "recipient", "text", "file", "reply", "deleted", "read", "created_at"]

    def get_text(self, obj):
        return "" if obj.deleted_for_all else obj.text

    def get_deleted(self, obj):
        return bool(obj.deleted_for_all)

    def get_read(self, obj):
        return obj.read_at is not None

    def get_file(self, obj):
        if not obj.file or obj.deleted_for_all:
            return None
        return {"url": f"/api/messages/{obj.pk}/file/", "name": obj.file_name,
                "size": obj.file_size, "kind": obj.file_kind}

    def get_reply(self, obj):
        rep = obj.reply_to
        if rep is None:
            return None
        gone = rep.deleted_for_all
        return {"id": rep.pk, "sender": rep.sender_id,
                "text": "" if gone else rep.text[:200],
                "file_name": "" if gone else rep.file_name,
                "deleted": bool(gone)}


class GroupMessageSerializer(serializers.ModelSerializer):
    sender = serializers.IntegerField(source="sender_id")
    group = serializers.IntegerField(source="group_id")
    sender_name = serializers.CharField(source="sender.display_name", read_only=True)
    file = serializers.SerializerMethodField()
    text = serializers.SerializerMethodField()
    reply = serializers.SerializerMethodField()
    deleted = serializers.SerializerMethodField()

    class Meta:
        model = GroupMessage
        fields = ["id", "group", "sender", "sender_name", "text", "file", "reply",
                  "deleted", "created_at"]

    def get_text(self, obj):
        return "" if obj.deleted_for_all else obj.text

    def get_deleted(self, obj):
        return bool(obj.deleted_for_all)

    def get_file(self, obj):
        if not obj.file or obj.deleted_for_all:
            return None
        return {"url": f"/api/groups/{obj.group_id}/messages/{obj.pk}/file/",
                "name": obj.file_name, "size": obj.file_size, "kind": obj.file_kind}

    def get_reply(self, obj):
        rep = obj.reply_to
        if rep is None:
            return None
        gone = rep.deleted_for_all
        return {"id": rep.pk, "sender": rep.sender_id, "sender_name": rep.sender.display_name,
                "text": "" if gone else rep.text[:200],
                "file_name": "" if gone else rep.file_name, "deleted": bool(gone)}


class ChatSerializer(serializers.Serializer):
    """Conversation de la liste latérale : un utilisateur + son dernier message."""
    user = UserSerializer()
    is_friend = serializers.BooleanField()
    blocked = serializers.BooleanField()
    last_message = MessageSerializer(allow_null=True)


class AdminUserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=6, required=False)

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "bio", "color", "is_active", "is_staff", "password"]

    PALETTE = ["#b93d64", "#1f7f74", "#a35718", "#5b5fc7", "#8a4fb3", "#2e7d32", "#c2571a", "#1c73c9"]

    def create(self, data):
        password = data.pop("password", None)
        if not password:
            raise serializers.ValidationError({"password": "Mot de passe requis."})
        user = User(**data)
        user.color = self.PALETTE[sum(map(ord, user.username)) % len(self.PALETTE)]
        user.set_password(password)
        user.save()
        return user

    def update(self, instance, data):
        password = data.pop("password", None)
        for key, value in data.items():
            setattr(instance, key, value)
        if password:
            instance.set_password(password)
        instance.save()
        return instance

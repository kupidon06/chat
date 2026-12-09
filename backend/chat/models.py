"""Modèle de données : utilisateur, liste d'amis, connexion (session de dialogue), message, blocage."""
import os
import uuid

from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models import Q


def avatar_path(instance, filename):
    return f"avatars/{uuid.uuid4().hex}{os.path.splitext(filename)[1].lower()[:10]}"


class User(AbstractUser):
    class Status(models.TextChoices):
        ACTIVE = "active", "Actif"
        INACTIVE = "inactive", "Inactif"

    status = models.CharField(max_length=8, choices=Status.choices, default=Status.INACTIVE)
    show_activity = models.BooleanField(default=True)
    bio = models.CharField(max_length=140, blank=True)
    color = models.CharField(max_length=7, default="#1c73c9")
    avatar = models.FileField(upload_to=avatar_path, blank=True)

    @property
    def display_name(self):
        return self.get_full_name().strip() or self.username


class Friendship(models.Model):
    """Liste d'amis : utilisateurs avec lesquels `owner` souhaite communiquer (relation orientée)."""
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="friendships")
    friend = models.ForeignKey(User, on_delete=models.CASCADE, related_name="friend_of")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["owner", "friend"], name="uniq_friendship"),
            models.CheckConstraint(condition=~Q(owner=models.F("friend")), name="no_self_friend"),
        ]


class Block(models.Model):
    """Un utilisateur en bloque un autre : plus aucun message ne peut circuler entre eux."""
    blocker = models.ForeignKey(User, on_delete=models.CASCADE, related_name="blocking")
    blocked = models.ForeignKey(User, on_delete=models.CASCADE, related_name="blocked_by")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["blocker", "blocked"], name="uniq_block"),
            models.CheckConstraint(condition=~Q(blocker=models.F("blocked")), name="no_self_block"),
        ]


class Connection(models.Model):
    """Session de dialogue entre deux utilisateurs actifs. Un utilisateur ne peut en avoir qu'une ouverte."""
    caller = models.ForeignKey(User, on_delete=models.CASCADE, related_name="calls_made")
    callee = models.ForeignKey(User, on_delete=models.CASCADE, related_name="calls_received")
    started_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    is_open = models.BooleanField(default=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["caller"], condition=Q(is_open=True), name="one_open_as_caller"),
            models.UniqueConstraint(fields=["callee"], condition=Q(is_open=True), name="one_open_as_callee"),
        ]

    def involves(self, user_id):
        return user_id in (self.caller_id, self.callee_id)

    def other(self, user_id):
        return self.callee_id if user_id == self.caller_id else self.caller_id


def attachment_path(instance, filename):
    return f"attachments/{uuid.uuid4().hex}{os.path.splitext(filename)[1].lower()[:10]}"


class Message(models.Model):
    class Kind(models.TextChoices):
        NONE = "", "Texte"
        FILE = "file", "Fichier"
        IMAGE = "image", "Image"
        AUDIO = "audio", "Audio"

    connection = models.ForeignKey(Connection, null=True, on_delete=models.SET_NULL, related_name="messages")
    sender = models.ForeignKey(User, on_delete=models.CASCADE, related_name="sent")
    recipient = models.ForeignKey(User, on_delete=models.CASCADE, related_name="received")
    reply_to = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="replies")
    text = models.TextField(blank=True)
    file = models.FileField(upload_to=attachment_path, blank=True)
    file_name = models.CharField(max_length=255, blank=True)
    file_size = models.PositiveBigIntegerField(default=0)
    file_kind = models.CharField(max_length=5, choices=Kind.choices, blank=True, default="")
    deleted_for_all = models.BooleanField(default=False)
    deleted_for_sender = models.BooleanField(default=False)
    deleted_for_recipient = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["sender", "recipient", "created_at"])]

    def is_between(self, a, b):
        return {self.sender_id, self.recipient_id} == {a, b}

    def hidden_for(self, user_id):
        return ((user_id == self.sender_id and self.deleted_for_sender)
                or (user_id == self.recipient_id and self.deleted_for_recipient))


class Group(models.Model):
    """Groupe de discussion (plusieurs membres, messages partagés)."""
    name = models.CharField(max_length=80)
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="owned_groups")
    color = models.CharField(max_length=7, default="#5b6ee1")
    members = models.ManyToManyField(User, through="GroupMember", related_name="chat_groups")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    @property
    def display_name(self):
        return self.name


class GroupMember(models.Model):
    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="group_memberships")
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["group", "user"], name="uniq_group_member")]
        ordering = ["joined_at"]


class GroupMessage(models.Model):
    group = models.ForeignKey(Group, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(User, on_delete=models.CASCADE, related_name="group_sent")
    reply_to = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL,
                                 related_name="group_replies")
    text = models.TextField(blank=True)
    file = models.FileField(upload_to=attachment_path, blank=True)
    file_name = models.CharField(max_length=255, blank=True)
    file_size = models.PositiveBigIntegerField(default=0)
    file_kind = models.CharField(max_length=5, choices=Message.Kind.choices, blank=True, default="")
    deleted_for_all = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    hidden_for = models.ManyToManyField(User, related_name="hidden_group_messages", blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["group", "created_at"])]


class Report(models.Model):
    """Signalement d'un message ou d'un utilisateur (visible dans l'admin Django)."""
    reporter = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reports_made")
    target = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reports_received")
    message_id = models.PositiveBigIntegerField(null=True, blank=True)
    group_id = models.PositiveBigIntegerField(null=True, blank=True)
    reason = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

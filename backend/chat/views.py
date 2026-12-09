import mimetypes
import re

from django.contrib.auth import authenticate
from django.db.models import Q
from django.http import FileResponse, HttpResponse
from django.utils.http import content_disposition_header
from rest_framework import status as http
from rest_framework import viewsets
from rest_framework.authtoken.models import Token
from rest_framework.permissions import AllowAny, IsAdminUser
from rest_framework.response import Response
from rest_framework.views import APIView

from . import previews, services
from .models import Block, Friendship, Group, GroupMessage, Message, Report, User
from .serializers import (AdminUserSerializer, ConnectionSerializer, GroupMessageSerializer,
                          MessageSerializer, UserSerializer, busy_ids_for)


def fail(err):
    return Response({"code": err.code, "detail": err.message}, status=err.status)


def serve_upload(request, field, ctype, inline, filename):
    """Sert un fichier avec support des requêtes HTTP Range (lecture audio/vidéo sur iOS)."""
    size = field.size
    range_header = (request.headers.get("Range") or "").strip()
    match = re.match(r"bytes=(\d*)-(\d*)$", range_header)
    if match and (match.group(1) or match.group(2)):
        start = int(match.group(1)) if match.group(1) else 0
        end = int(match.group(2)) if match.group(2) else size - 1
        if start >= size or start > end:
            response = HttpResponse(status=416)
            response["Content-Range"] = f"bytes */{size}"
            return response
        end = min(end, size - 1)
        length = end - start + 1
        with field.open("rb") as handle:
            handle.seek(start)
            data = handle.read(length)
        response = HttpResponse(data, status=206, content_type=ctype)
        response["Content-Range"] = f"bytes {start}-{end}/{size}"
    else:
        response = FileResponse(field.open("rb"), content_type=ctype,
                                as_attachment=not inline, filename=filename)
    response["Accept-Ranges"] = "bytes"
    response["Content-Disposition"] = content_disposition_header(not inline, filename)
    response["X-Content-Type-Options"] = "nosniff"
    return response


def serialize_users(users, request, **extra):
    users = list(users)
    ctx = {"busy_ids": busy_ids_for([u.pk for u in users]), "request": request,
           "viewer": getattr(request, "user", None), **extra}
    return UserSerializer(users, many=True, context=ctx).data


def blocked_ids_of(user):
    rows = (Block.objects.filter(Q(blocker=user) | Q(blocked=user))
            .values_list("blocker_id", "blocked_id"))
    return {row[0] if row[1] == user.pk else row[1] for row in rows}


class LoginView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        user = authenticate(username=request.data.get("username", ""), password=request.data.get("password", ""))
        if user is None:
            return Response({"code": "bad_credentials", "detail": "Identifiants incorrects."}, status=401)
        token, _ = Token.objects.get_or_create(user=user)
        return Response({"token": token.key, "user": UserSerializer(user).data})


class LogoutView(APIView):
    def post(self, request):
        services.set_status(request.user, User.Status.INACTIVE)
        Token.objects.filter(user=request.user).delete()
        return Response(status=http.HTTP_204_NO_CONTENT)


class MeView(APIView):
    def get(self, request):
        return Response(UserSerializer(request.user).data)

    def patch(self, request):
        try:
            if "bio" in request.data:
                request.user.bio = str(request.data["bio"])[:140]
                request.user.save(update_fields=["bio"])
            if "first_name" in request.data:
                request.user.first_name = str(request.data["first_name"])[:150]
                request.user.save(update_fields=["first_name"])
            if "show_activity" in request.data:
                request.user.show_activity = bool(request.data["show_activity"])
                request.user.save(update_fields=["show_activity"])
                if request.user.show_activity:
                    services.set_status(request.user, User.Status.ACTIVE)
                else:
                    services.set_status(request.user, User.Status.INACTIVE)
            if "status" in request.data:
                services.set_status(request.user, request.data["status"])
        except services.ServiceError as e:
            return fail(e)
        services.broadcast_presence(request.user)
        return Response(UserSerializer(request.user).data)


class AvatarView(APIView):
    """GET /api/users/<pk>/avatar/ (lecture) et POST/DELETE /api/me/avatar/ (édition)."""

    def get(self, request, pk=None):
        if pk is None:
            user = request.user
        else:
            user = User.objects.filter(pk=pk).first()
        if user is None or not user.avatar:
            return Response(status=404)
        ctype = mimetypes.guess_type(user.avatar.name)[0] or "application/octet-stream"
        response = FileResponse(user.avatar.open("rb"), content_type=ctype)
        response["Cache-Control"] = "private, max-age=300"
        response["X-Content-Type-Options"] = "nosniff"
        return response

    def post(self, request, pk=None):
        upload = request.FILES.get("avatar")
        if upload is None:
            return Response({"code": "empty", "detail": "Aucune image fournie."}, status=400)
        if not (upload.content_type or "").startswith("image/"):
            return Response({"code": "bad_type", "detail": "Le fichier doit être une image."}, status=400)
        if upload.size > 5 * 1024 * 1024:
            return Response({"code": "too_large", "detail": "Image trop volumineuse (5 Mo maximum)."}, status=413)
        if request.user.avatar:
            request.user.avatar.delete(save=False)
        request.user.avatar = upload
        request.user.save(update_fields=["avatar"])
        services.broadcast_presence(request.user)
        return Response(UserSerializer(request.user).data)

    def delete(self, request, pk=None):
        if request.user.avatar:
            request.user.avatar.delete(save=False)
            request.user.avatar = ""
            request.user.save(update_fields=["avatar"])
        services.broadcast_presence(request.user)
        return Response(UserSerializer(request.user).data)


class UserSearchView(APIView):
    def get(self, request):
        q = request.query_params.get("q", "").strip()
        qs = User.objects.filter(is_active=True).exclude(pk=request.user.pk)
        if q:
            qs = qs.filter(Q(username__icontains=q) | Q(first_name__icontains=q))
        friend_ids = set(Friendship.objects.filter(owner=request.user).values_list("friend_id", flat=True))
        blocked = blocked_ids_of(request.user)
        blocked_by_me = set(Block.objects.filter(blocker=request.user).values_list("blocked_id", flat=True))
        data = serialize_users(qs.order_by("username")[:20], request)
        for item in data:
            item["is_friend"] = item["id"] in friend_ids
            item["blocked"] = item["id"] in blocked
            item["blocked_by_me"] = item["id"] in blocked_by_me
        return Response(data)


class FriendsView(APIView):
    def get(self, request):
        friends = [f.friend for f in Friendship.objects.filter(owner=request.user).select_related("friend")
                   .order_by("friend__username")]
        data = serialize_users(friends, request)
        for item in data:
            last = services.history(request.user.pk, item["id"], limit=1)
            item["last_message"] = MessageSerializer(last[0]).data if last else None
        return Response(data)

    def post(self, request):
        try:
            friend = User.objects.get(pk=int(request.data.get("user_id", 0)), is_active=True)
        except (User.DoesNotExist, ValueError, TypeError):
            return Response({"code": "not_found", "detail": "Utilisateur introuvable."}, status=404)
        if friend.pk == request.user.pk:
            return Response({"code": "self", "detail": "Impossible de s'ajouter soi-même."}, status=400)
        _, created = Friendship.objects.get_or_create(owner=request.user, friend=friend)
        return Response(serialize_users([friend], request)[0],
                        status=http.HTTP_201_CREATED if created else http.HTTP_200_OK)


class FriendDetailView(APIView):
    def delete(self, request, pk):
        Friendship.objects.filter(owner=request.user, friend_id=pk).delete()
        conn = services.open_connection_of(request.user.pk)
        if conn and conn.other(request.user.pk) == pk:
            services.close_connection(request.user, conn.pk)
        return Response(status=http.HTTP_204_NO_CONTENT)


class ChatsView(APIView):
    """Liste latérale : amis + conversations existantes (même sans amitié)."""

    def get(self, request):
        return Response(services.chats(request.user))


class BlocksView(APIView):
    def get(self, request):
        rows = (Block.objects.filter(blocker=request.user).select_related("blocked")
                .order_by("blocked__username"))
        return Response(serialize_users([b.blocked for b in rows], request))

    def post(self, request):
        try:
            target = services.block_user(request.user, int(request.data.get("user_id", 0)))
        except (ValueError, TypeError):
            return Response({"code": "bad_request", "detail": "Paramètre invalide."}, status=400)
        except services.ServiceError as e:
            return fail(e)
        return Response(serialize_users([target], request)[0], status=http.HTTP_201_CREATED)


class BlockDetailView(APIView):
    def delete(self, request, pk):
        try:
            services.unblock_user(request.user, pk)
        except services.ServiceError as e:
            return fail(e)
        user = User.objects.filter(pk=pk).first()
        return Response(serialize_users([user], request)[0] if user else {})


class ConnectionsView(APIView):
    def get(self, request):
        conn = services.open_connection_of(request.user.pk)
        return Response(ConnectionSerializer(conn).data if conn else None)

    def post(self, request):
        try:
            conn = services.request_connection(request.user, int(request.data.get("callee", 0)))
        except (ValueError, TypeError):
            return Response({"code": "bad_request", "detail": "Paramètre invalide."}, status=400)
        except services.ServiceError as e:
            return fail(e)
        return Response(ConnectionSerializer(conn).data, status=http.HTTP_201_CREATED)


class ConnectionCloseView(APIView):
    def post(self, request, pk):
        try:
            conn = services.close_connection(request.user, pk)
        except services.ServiceError as e:
            return fail(e)
        return Response(ConnectionSerializer(conn).data)


class MessagesView(APIView):
    def get(self, request):
        try:
            peer = int(request.query_params.get("with", 0))
        except ValueError:
            return Response({"code": "bad_request", "detail": "Paramètre invalide."}, status=400)
        services.mark_read(request.user.pk, peer)
        return Response(MessageSerializer(services.history(request.user.pk, peer), many=True).data)

    def post(self, request):
        try:
            reply_to = int(request.data.get("reply_to") or 0) or None
            msg = services.create_message(request.user, int(request.data.get("to", 0)),
                                          request.data.get("text", ""), request.FILES.get("file"),
                                          reply_to)
        except (ValueError, TypeError):
            return Response({"code": "bad_request", "detail": "Paramètre invalide."}, status=400)
        except services.ServiceError as e:
            return fail(e)
        return Response(MessageSerializer(msg).data, status=http.HTTP_201_CREATED)


class ReadView(APIView):
    """Marque comme « vus » les messages reçus de `with` (appelé quand la conversation est ouverte)."""

    def post(self, request):
        try:
            peer = int(request.data.get("with", 0))
        except (ValueError, TypeError):
            return Response({"code": "bad_request", "detail": "Paramètre invalide."}, status=400)
        return Response({"ids": services.mark_read(request.user.pk, peer)})


class MessageDetailView(APIView):
    def delete(self, request, pk):
        scope = "all" if request.query_params.get("scope") == "all" else "me"
        try:
            services.delete_message(request.user, pk, scope)
        except services.ServiceError as e:
            return fail(e)
        return Response(status=http.HTTP_204_NO_CONTENT)


class MessageFileView(APIView):
    def get(self, request, pk):
        try:
            msg = Message.objects.get(pk=pk)
        except Message.DoesNotExist:
            return Response(status=404)
        if (not msg.file or msg.deleted_for_all
                or request.user.pk not in (msg.sender_id, msg.recipient_id)
                or msg.hidden_for(request.user.pk)):
            return Response(status=404)
        download = request.query_params.get("download") == "1"
        guessed = mimetypes.guess_type(msg.file_name)[0] or "application/octet-stream"
        inline_kind = (msg.file_kind in (Message.Kind.IMAGE, Message.Kind.AUDIO)
                       or guessed in ("application/pdf", "text/plain"))
        inline = inline_kind and not download
        ctype = guessed if inline_kind else "application/octet-stream"
        response = serve_upload(request, msg.file, ctype, inline, msg.file_name)
        if inline:
            response["Cache-Control"] = "private, max-age=3600"
        return response


class LinkPreviewView(APIView):
    """Récupère les métadonnées OpenGraph d'un lien (avec protection SSRF + cache)."""

    def get(self, request):
        url = (request.query_params.get("url") or "").strip()
        if not url:
            return Response({"code": "bad_request", "detail": "URL manquante."}, status=400)
        data = previews.cached_preview(url)
        if not data:
            return Response({"ok": False})
        return Response({"ok": True, **data})


class AdminUserViewSet(viewsets.ModelViewSet):
    """Enregistrement des utilisateurs par l'administrateur."""
    permission_classes = [IsAdminUser]
    serializer_class = AdminUserSerializer
    queryset = User.objects.order_by("username")


# ---- groupes ----------------------------------------------------------------
def _member_group(user, pk):
    group = Group.objects.filter(pk=pk, memberships__user=user).select_related("owner").first()
    if group is None:
        raise services.ServiceError("not_found", "Groupe introuvable.", 404)
    return group


class GroupsView(APIView):
    def get(self, request):
        return Response(services.groups_for_user(request.user))

    def post(self, request):
        try:
            group = services.create_group(request.user, request.data.get("name", ""),
                                          request.data.get("member_ids") or request.data.get("members"))
        except services.ServiceError as e:
            return fail(e)
        return Response(services.group_payload(group, request.user), status=http.HTTP_201_CREATED)


class GroupDetailView(APIView):
    def get(self, request, pk):
        try:
            group = _member_group(request.user, pk)
        except services.ServiceError as e:
            return fail(e)
        return Response(services.group_payload(group, request.user))

    def patch(self, request, pk):
        try:
            group = _member_group(request.user, pk)
            services.rename_group(request.user, group, request.data.get("name", ""))
        except services.ServiceError as e:
            return fail(e)
        return Response(services.group_payload(group, request.user))

    def delete(self, request, pk):
        try:
            _member_group(request.user, pk)
            services.remove_group_member(request.user, Group.objects.get(pk=pk), request.user.pk)
        except services.ServiceError as e:
            return fail(e)
        return Response(status=http.HTTP_204_NO_CONTENT)


class GroupMembersView(APIView):
    def post(self, request, pk):
        try:
            group = _member_group(request.user, pk)
            services.add_group_members(request.user, group,
                                       request.data.get("member_ids") or request.data.get("members"))
        except services.ServiceError as e:
            return fail(e)
        return Response(services.group_payload(group, request.user))


class GroupMemberDetailView(APIView):
    def delete(self, request, pk, user_id):
        try:
            group = _member_group(request.user, pk)
            group = services.remove_group_member(request.user, group, user_id)
        except services.ServiceError as e:
            return fail(e)
        return Response(services.group_payload(group, request.user) if group else None)


class GroupMessagesView(APIView):
    def get(self, request, pk):
        try:
            group = _member_group(request.user, pk)
        except services.ServiceError as e:
            return fail(e)
        return Response(GroupMessageSerializer(services.group_history(request.user, group), many=True).data)

    def post(self, request, pk):
        try:
            group = _member_group(request.user, pk)
            reply_to = int(request.data.get("reply_to") or 0) or None
            msg = services.create_group_message(request.user, group.pk,
                                                request.data.get("text", ""),
                                                request.FILES.get("file"), reply_to)
        except (ValueError, TypeError):
            return Response({"code": "bad_request", "detail": "Paramètre invalide."}, status=400)
        except services.ServiceError as e:
            return fail(e)
        return Response(GroupMessageSerializer(msg).data, status=http.HTTP_201_CREATED)


class GroupMessageDetailView(APIView):
    def delete(self, request, pk, message_id):
        scope = "all" if request.query_params.get("scope") == "all" else "me"
        try:
            services.delete_group_message(request.user, pk, message_id, scope)
        except services.ServiceError as e:
            return fail(e)
        return Response(status=http.HTTP_204_NO_CONTENT)


class GroupMessageFileView(APIView):
    def get(self, request, pk, message_id):
        try:
            _member_group(request.user, pk)
        except services.ServiceError:
            return Response(status=404)
        msg = GroupMessage.objects.filter(pk=message_id, group_id=pk).first()
        if msg is None or not msg.file or msg.deleted_for_all or msg.hidden_for.filter(pk=request.user.pk).exists():
            return Response(status=404)
        download = request.query_params.get("download") == "1"
        guessed = mimetypes.guess_type(msg.file_name)[0] or "application/octet-stream"
        inline_kind = (msg.file_kind in (Message.Kind.IMAGE, Message.Kind.AUDIO)
                       or guessed in ("application/pdf", "text/plain"))
        inline = inline_kind and not download
        ctype = guessed if inline_kind else "application/octet-stream"
        response = serve_upload(request, msg.file, ctype, inline, msg.file_name)
        if inline:
            response["Cache-Control"] = "private, max-age=3600"
        return response


class ReportsView(APIView):
    """Signaler un message (ou un utilisateur) à l'administration."""

    def post(self, request):
        try:
            target_id = int(request.data.get("user_id", 0))
        except (ValueError, TypeError):
            return Response({"code": "bad_request", "detail": "Paramètre invalide."}, status=400)
        if target_id == request.user.pk:
            return Response({"code": "self", "detail": "Impossible de se signaler soi-même."}, status=400)
        target = User.objects.filter(pk=target_id).first()
        if target is None:
            return Response({"code": "not_found", "detail": "Utilisateur introuvable."}, status=404)
        Report.objects.create(
            reporter=request.user, target=target,
            message_id=request.data.get("message_id") or None,
            group_id=request.data.get("group_id") or None,
            reason=str(request.data.get("reason", ""))[:200],
        )
        return Response({"ok": True}, status=http.HTTP_201_CREATED)

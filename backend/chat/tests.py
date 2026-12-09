"""Tests unitaires et d'intégration (API REST, règles métier, WebSocket)."""
import shutil
import tempfile

from channels.testing import WebsocketCommunicator
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from config.asgi import application

from .models import (Connection, Friendship, Group, GroupMember, GroupMessage, Message,
                     Report, User)

MEDIA = tempfile.mkdtemp()


def make_user(name, status="inactive", **kw):
    return User.objects.create_user(username=name, password="secret123", status=status, **kw)


def client_for(user):
    token, _ = Token.objects.get_or_create(user=user)
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")
    return c


def befriend(a, b):
    Friendship.objects.get_or_create(owner=a, friend=b)


@override_settings(MEDIA_ROOT=MEDIA)
class ApiTests(TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        self.alice = make_user("alice", "active")
        self.bob = make_user("bob", "active")
        self.carol = make_user("carol", "active")
        self.a, self.b, self.c = map(client_for, (self.alice, self.bob, self.carol))
        befriend(self.alice, self.bob)
        befriend(self.bob, self.alice)

    # --- authentification / administration
    def test_login_ok_and_wrong_password(self):
        ok = APIClient().post("/api/auth/login/", {"username": "alice", "password": "secret123"}, format="json")
        self.assertEqual(ok.status_code, 200)
        self.assertIn("token", ok.data)
        bad = APIClient().post("/api/auth/login/", {"username": "alice", "password": "nope"}, format="json")
        self.assertEqual(bad.status_code, 401)

    def test_api_requires_authentication(self):
        self.assertEqual(APIClient().get("/api/friends/").status_code, 401)

    def test_only_admin_registers_users(self):
        payload = {"username": "dave", "password": "pass1234", "first_name": "Dave"}
        self.assertEqual(self.a.post("/api/admin/users/", payload, format="json").status_code, 403)
        boss = User.objects.create_user("boss", password="x12345", is_staff=True)
        r = client_for(boss).post("/api/admin/users/", payload, format="json")
        self.assertEqual(r.status_code, 201)
        login = APIClient().post("/api/auth/login/", {"username": "dave", "password": "pass1234"}, format="json")
        self.assertEqual(login.status_code, 200)

    # --- liste d'amis
    def test_add_and_remove_friend(self):
        self.assertEqual(self.a.post("/api/friends/", {"user_id": self.carol.pk}, format="json").status_code, 201)
        self.assertEqual(len(self.a.get("/api/friends/").data), 2)
        self.assertEqual(self.a.delete(f"/api/friends/{self.carol.pk}/").status_code, 204)
        self.assertEqual(len(self.a.get("/api/friends/").data), 1)

    def test_cannot_add_self(self):
        self.assertEqual(self.a.post("/api/friends/", {"user_id": self.alice.pk}, format="json").status_code, 400)

    def test_user_search(self):
        r = self.a.get("/api/users/?q=car")
        self.assertEqual([u["username"] for u in r.data], ["carol"])

    # --- statuts
    def test_status_change(self):
        r = self.a.patch("/api/me/", {"status": "inactive"}, format="json")
        self.assertEqual(r.data["status"], "inactive")
        self.assertEqual(self.a.patch("/api/me/", {"status": "zzz"}, format="json").status_code, 400)

    def test_toggle_activity_hides_status_from_others(self):
        self.alice.status = "active"
        self.alice.save()
        bob_view = {u["username"]: u for u in self.b.get("/api/friends/").data}["alice"]
        self.assertEqual(bob_view["status"], "active")
        r = self.a.patch("/api/me/", {"show_activity": False}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data["show_activity"])
        self.assertEqual(r.data["status"], "inactive")
        bob_view = {u["username"]: u for u in self.b.get("/api/friends/").data}["alice"]
        self.assertEqual(bob_view["status"], "inactive")
        self.assertFalse(self.a.get("/api/me/").data["show_activity"])
        self.assertTrue(self.a.patch("/api/me/", {"show_activity": True}, format="json").data["show_activity"])

    def test_going_inactive_closes_connection(self):
        self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        self.a.patch("/api/me/", {"status": "inactive"}, format="json")
        self.assertFalse(Connection.objects.filter(is_open=True).exists())

    # --- connexions
    def test_connection_established(self):
        r = self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertTrue(self.b.get("/api/connections/").data["is_open"])
        self.assertTrue(self.a.get("/api/friends/").data[0]["busy"])

    def test_connection_refused_if_callee_inactive(self):
        self.bob.status = "inactive"; self.bob.save()
        r = self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        self.assertEqual((r.status_code, r.data["code"]), (409, "callee_inactive"))

    def test_connection_refused_if_caller_inactive(self):
        self.alice.status = "inactive"; self.alice.save()
        r = self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        self.assertEqual(r.data["code"], "caller_inactive")

    def test_connection_refused_if_callee_busy(self):
        befriend(self.carol, self.bob)
        self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        r = self.c.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        self.assertEqual((r.status_code, r.data["code"]), (409, "callee_busy"))

    def test_connection_refused_if_not_friend(self):
        r = self.a.post("/api/connections/", {"callee": self.carol.pk}, format="json")
        self.assertEqual(r.data["code"], "not_friend")

    def test_close_connection_frees_both(self):
        cid = self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json").data["id"]
        self.assertEqual(self.b.post(f"/api/connections/{cid}/close/").status_code, 200)
        self.assertIsNone(self.a.get("/api/connections/").data)
        self.assertEqual(self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json").status_code, 201)

    def test_third_party_cannot_close_connection(self):
        cid = self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json").data["id"]
        self.assertEqual(self.c.post(f"/api/connections/{cid}/close/").status_code, 404)

    # --- messages
    def test_message_without_connection_to_stranger(self):
        r = self.c.post("/api/messages/", {"to": self.alice.pk, "text": "bonjour"})
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.a.get(f"/api/messages/?with={self.carol.pk}").data[0]["text"], "bonjour")

    def test_cannot_message_inactive_user(self):
        self.bob.status, self.bob.is_active = "inactive", False
        self.bob.save()
        r = self.a.post("/api/messages/", {"to": self.bob.pk, "text": "salut"})
        self.assertEqual((r.status_code, r.data["code"]), (404, "not_found"))

    def test_reply_to_message(self):
        first = self.a.post("/api/messages/", {"to": self.bob.pk, "text": "question"}).data
        r = self.b.post("/api/messages/", {"to": self.alice.pk, "text": "réponse", "reply_to": first["id"]})
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["reply"]["id"], first["id"])
        self.assertEqual(r.data["reply"]["text"], "question")

    def test_delete_message_for_me_and_everyone(self):
        mid = self.a.post("/api/messages/", {"to": self.bob.pk, "text": "secret"}).data["id"]
        self.assertEqual(self.b.delete(f"/api/messages/{mid}/").status_code, 204)
        self.assertEqual(self.b.get(f"/api/messages/?with={self.alice.pk}").data, [])
        self.assertEqual(len(self.a.get(f"/api/messages/?with={self.bob.pk}").data), 1)
        # Bob ne peut pas supprimer pour tout le monde, Alice si.
        self.assertEqual(self.b.delete(f"/api/messages/{mid}/?scope=all").status_code, 403)
        self.assertEqual(self.a.delete(f"/api/messages/{mid}/?scope=all").status_code, 204)
        gone = self.a.get(f"/api/messages/?with={self.bob.pk}").data[0]
        self.assertTrue(gone["deleted"])
        self.assertEqual(gone["text"], "")
        self.assertIsNone(gone["file"])

    def test_block_prevents_messages_both_ways(self):
        self.assertEqual(self.a.post("/api/blocks/", {"user_id": self.bob.pk}, format="json").status_code, 201)
        self.assertEqual(self.b.post("/api/messages/", {"to": self.alice.pk, "text": "hey"}).data["code"], "blocked")
        self.assertEqual(self.a.post("/api/messages/", {"to": self.bob.pk, "text": "hey"}).data["code"], "blocked")
        self.assertEqual([u["id"] for u in self.a.get("/api/blocks/").data], [self.bob.pk])
        self.assertEqual(self.a.delete(f"/api/blocks/{self.bob.pk}/").status_code, 200)
        self.assertEqual(self.a.post("/api/messages/", {"to": self.bob.pk, "text": "ok"}).status_code, 201)

    def test_read_receipt_turns_blue(self):
        self.a.post("/api/messages/", {"to": self.bob.pk, "text": "vu ?"})
        self.assertFalse(self.a.get(f"/api/messages/?with={self.bob.pk}").data[0]["read"])
        self.b.get(f"/api/messages/?with={self.alice.pk}")  # Bob ouvre la conversation
        self.assertTrue(self.a.get(f"/api/messages/?with={self.bob.pk}").data[0]["read"])

    def test_link_preview_blocks_private_and_bad_scheme(self):
        self.assertFalse(self.a.get("/api/link-preview/?url=http://127.0.0.1:8000/").data["ok"])
        self.assertFalse(self.a.get("/api/link-preview/?url=http://192.168.1.1/").data["ok"])
        self.assertFalse(self.a.get("/api/link-preview/?url=file:///etc/passwd").data["ok"])
        self.assertEqual(self.a.get("/api/link-preview/").status_code, 400)

    def test_file_inline_then_download(self):
        up = SimpleUploadedFile("doc.pdf", b"%PDF-1.4 demo", content_type="application/pdf")
        url = self.a.post("/api/messages/", {"to": self.bob.pk, "file": up}).data["file"]["url"]
        inline = self.b.get(url)
        self.assertIn("inline", inline["Content-Disposition"])
        forced = self.b.get(url + "?download=1")
        self.assertIn("attachment", forced["Content-Disposition"])

    # --- groupes
    def test_group_create_and_exchange(self):
        r = self.a.post("/api/groups/", {"name": "Projet", "member_ids": [self.bob.pk, self.carol.pk]}, format="json")
        self.assertEqual(r.status_code, 201)
        gid = r.data["id"]
        self.assertEqual(r.data["member_count"], 3)
        self.assertEqual(self.b.get(f"/api/groups/{gid}/messages/").status_code, 200)
        self.assertEqual(self.b.post(f"/api/groups/{gid}/messages/", {"text": "salut"}).status_code, 201)
        self.assertEqual([m["text"] for m in self.c.get(f"/api/groups/{gid}/messages/").data], ["salut"])
        dave = make_user("dave", "active")
        self.assertEqual(client_for(dave).get(f"/api/groups/{gid}/messages/").status_code, 404)

    def test_group_reply_delete_and_remove_member(self):
        gid = self.a.post("/api/groups/", {"name": "G", "member_ids": [self.bob.pk]},
                          format="json").data["id"]
        first = self.a.post(f"/api/groups/{gid}/messages/", {"text": "q"}).data
        r = self.b.post(f"/api/groups/{gid}/messages/", {"text": "r", "reply_to": first["id"]})
        self.assertEqual(r.data["reply"]["id"], first["id"])
        self.assertEqual(self.b.delete(f"/api/groups/{gid}/messages/{first['id']}/").status_code, 204)
        self.assertEqual([m["text"] for m in self.b.get(f"/api/groups/{gid}/messages/").data], ["r"])
        self.assertEqual(self.a.delete(f"/api/groups/{gid}/members/{self.bob.pk}/").status_code, 200)
        self.assertEqual(self.b.get(f"/api/groups/{gid}/messages/").status_code, 404)

    def test_group_name_required(self):
        self.assertEqual(self.a.post("/api/groups/", {"name": "  "}, format="json").status_code, 400)

    def test_report_message(self):
        mid = self.a.post("/api/messages/", {"to": self.bob.pk, "text": "spam"}).data["id"]
        r = self.b.post("/api/reports/", {"user_id": self.alice.pk, "message_id": mid}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertEqual(Report.objects.count(), 1)
        self.assertEqual(self.a.post("/api/reports/", {"user_id": self.alice.pk}, format="json").status_code, 400)

    def test_file_range_request(self):
        up = SimpleUploadedFile("a.bin", b"0123456789", content_type="audio/webm")
        url = self.a.post("/api/messages/", {"to": self.bob.pk, "file": up}).data["file"]["url"]
        r = self.b.get(url, HTTP_RANGE="bytes=2-5")
        self.assertEqual(r.status_code, 206)
        self.assertEqual(r.content, b"2345")
        self.assertEqual(r["Content-Range"], "bytes 2-5/10")
        self.assertEqual(r["Accept-Ranges"], "bytes")

    def test_audio_is_transcoded_to_m4a(self):
        import io
        import wave

        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(8000)
            wav.writeframes(b"\x00\x00" * 800)
        upload = SimpleUploadedFile("voice.wav", buffer.getvalue(), content_type="audio/wav")
        data = self.a.post("/api/messages/", {"to": self.bob.pk, "file": upload}).data
        self.assertEqual(data["file"]["kind"], "audio")
        self.assertTrue(data["file"]["name"].endswith(".m4a"))

    def test_chats_include_strangers_with_history(self):
        self.c.post("/api/messages/", {"to": self.alice.pk, "text": "coucou"})
        rows = {r["username"]: r for r in self.a.get("/api/chats/").data}
        self.assertIn("carol", rows)
        self.assertFalse(rows["carol"]["is_friend"])
        self.assertEqual(rows["carol"]["last_message"]["text"], "coucou")

    def test_profile_update_and_avatar(self):
        r = self.a.patch("/api/me/", {"bio": "Salut !", "first_name": "Alice L."}, format="json")
        self.assertEqual((r.data["bio"], r.data["first_name"]), ("Salut !", "Alice L."))
        up = SimpleUploadedFile("me.png", b"\x89PNG\r\n", content_type="image/png")
        r = self.a.post("/api/me/avatar/", {"avatar": up})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["avatar"])
        self.assertEqual(self.b.get(r.data["avatar"]).status_code, 200)
        bad = SimpleUploadedFile("x.txt", b"x", content_type="text/plain")
        self.assertEqual(self.a.post("/api/me/avatar/", {"avatar": bad}).status_code, 400)
        self.assertEqual(self.a.delete("/api/me/avatar/").status_code, 200)
        self.assertIsNone(self.a.get("/api/me/").data["avatar"])

    def test_message_exchange_and_history(self):
        self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        self.assertEqual(self.a.post("/api/messages/", {"to": self.bob.pk, "text": "salut"}).status_code, 201)
        self.b.post("/api/messages/", {"to": self.alice.pk, "text": "coucou"})
        texts = [m["text"] for m in self.a.get(f"/api/messages/?with={self.bob.pk}").data]
        self.assertEqual(texts, ["salut", "coucou"])
        self.assertEqual(self.c.get(f"/api/messages/?with={self.bob.pk}").data, [])

    def test_empty_message_rejected(self):
        self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        self.assertEqual(self.a.post("/api/messages/", {"to": self.bob.pk, "text": "  "}).status_code, 400)

    def test_file_upload_download_and_access_control(self):
        self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        up = SimpleUploadedFile("rapport.pdf", b"%PDF-1.4 demo", content_type="application/pdf")
        r = self.a.post("/api/messages/", {"to": self.bob.pk, "file": up})
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data["file"]["kind"], "file")
        url = r.data["file"]["url"]
        got = self.b.get(url)
        self.assertEqual(b"".join(got.streaming_content), b"%PDF-1.4 demo")
        self.assertEqual(self.c.get(url).status_code, 404)

    def test_image_kind_detected(self):
        self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        up = SimpleUploadedFile("p.png", b"\x89PNG", content_type="image/png")
        r = self.a.post("/api/messages/", {"to": self.bob.pk, "file": up})
        self.assertEqual(r.data["file"]["kind"], "image")

    @override_settings(MAX_UPLOAD_BYTES=10)
    def test_file_too_large(self):
        self.a.post("/api/connections/", {"callee": self.bob.pk}, format="json")
        up = SimpleUploadedFile("big.bin", b"x" * 50)
        self.assertEqual(self.a.post("/api/messages/", {"to": self.bob.pk, "file": up}).status_code, 413)


class WebsocketTests(TransactionTestCase):
    async def _connect(self, key):
        comm = WebsocketCommunicator(application, f"/ws/?token={key}")
        ok, _ = await comm.connect()
        return comm, ok

    def test_call_signaling(self):
        import asyncio
        alice, bob = make_user("alice", "active"), make_user("bob", "active")
        ta, tb = Token.objects.create(user=alice), Token.objects.create(user=bob)

        async def scenario():
            ca, ok_a = await self._connect(ta.key)
            cb, ok_b = await self._connect(tb.key)
            self.assertTrue(ok_a and ok_b)
            await ca.send_json_to({"type": "call", "to": bob.pk, "action": "offer",
                                   "call_id": "abc123", "sdp": {"type": "offer", "sdp": "v=0"}})
            event = await cb.receive_json_from()
            self.assertEqual(event["event"], "call")
            self.assertEqual(event["action"], "offer")
            self.assertEqual(event["call_id"], "abc123")
            self.assertEqual(event["from"], alice.pk)
            self.assertEqual(event["from_user"]["id"], alice.pk)
            await ca.send_json_to({"type": "call", "to": bob.pk, "action": "end", "call_id": "abc123"})
            self.assertEqual((await cb.receive_json_from())["action"], "end")
            await ca.disconnect(); await cb.disconnect()

        asyncio.run(scenario())

    def test_realtime_flow(self):
        import asyncio
        from asgiref.sync import sync_to_async

        alice, bob = make_user("alice", "active"), make_user("bob", "active")
        befriend(alice, bob)
        ta, tb = Token.objects.create(user=alice), Token.objects.create(user=bob)

        async def scenario():
            ca, ok_a = await self._connect(ta.key)
            cb, ok_b = await self._connect(tb.key)
            self.assertTrue(ok_a and ok_b)
            bad, ok_bad = await self._connect("invalid")
            self.assertFalse(ok_bad)

            from . import services
            await sync_to_async(services.request_connection)(alice, bob.pk)
            events = []
            for _ in range(2):  # connection + présence de Bob (Bob ne figure pas dans les amis d'Alice à l'envers)
                events.append((await cb.receive_json_from())["event"])
            self.assertIn("connection", events)

            await sync_to_async(services.create_message)(alice, bob.pk, "temps réel")
            seen = None
            for _ in range(5):
                ev = await cb.receive_json_from()
                if ev["event"] == "message":
                    seen = ev; break
            self.assertEqual(seen["message"]["text"], "temps réel")

            await ca.send_json_to({"type": "typing", "to": bob.pk})
            for _ in range(5):
                ev = await cb.receive_json_from()
                if ev["event"] == "typing":
                    self.assertEqual(ev["from"], alice.pk); break
            else:
                self.fail("typing non reçu")
            await ca.disconnect(); await cb.disconnect()

        asyncio.run(scenario())

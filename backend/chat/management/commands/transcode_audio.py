"""Convertit les anciens messages vocaux en M4A/AAC (compatible iPhone)."""
import os

from django.core.management.base import BaseCommand

from chat.models import GroupMessage, Message
from chat.services import transcode_field


class Command(BaseCommand):
    help = "Transcode en M4A les messages audio existants (WebM/OGG/WAV…)."

    def handle(self, *args, **options):
        converted = 0
        seen = 0
        for model in (Message, GroupMessage):
            queryset = model.objects.filter(file_kind="audio").exclude(file="").only(
                "id", "file", "file_name", "file_size")
            for message in queryset.iterator():
                name = (message.file.name or "").lower()
                if name.endswith((".m4a", ".mp4", ".mp3", ".aac")):
                    continue
                seen += 1
                content = transcode_field(message.file)
                if content is None:
                    self.stderr.write(f"échec: {model.__name__}#{message.pk}")
                    continue
                old_name = message.file.name
                base = os.path.splitext(message.file_name or message.file.name)[0][:240] or "voice"
                new_name = base + ".m4a"
                message.file.save(new_name, content, save=False)
                message.file_name = new_name[:255]
                message.file_size = content.size
                message.save(update_fields=["file", "file_name", "file_size"])
                try:
                    message.file.storage.delete(old_name)
                except Exception:
                    pass
                converted += 1
        self.stdout.write(f"Vocaux convertis en M4A : {converted}/{seen}")

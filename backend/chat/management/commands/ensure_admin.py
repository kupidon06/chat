import os

from django.core.management.base import BaseCommand

from chat.models import User


class Command(BaseCommand):
    help = "Crée l'administrateur initial depuis DJANGO_SUPERUSER_USERNAME / DJANGO_SUPERUSER_PASSWORD."

    def handle(self, *args, **options):
        username = os.environ.get("DJANGO_SUPERUSER_USERNAME")
        password = os.environ.get("DJANGO_SUPERUSER_PASSWORD")
        if not username or not password:
            return
        user, created = User.objects.get_or_create(username=username, defaults={"is_staff": True, "is_superuser": True})
        if created:
            user.set_password(password)
            user.save()
            self.stdout.write(f"Administrateur « {username} » créé.")

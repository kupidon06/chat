#!/bin/sh
set -e
python manage.py migrate --noinput
python manage.py collectstatic --noinput
python manage.py ensure_admin
exec daphne -b 0.0.0.0 -p 8000 config.asgi:application

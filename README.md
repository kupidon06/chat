# Ma Messagerie — курсовая работа, вариант 5

Django + Channels (WebSocket) · PostgreSQL · Redis · React (Vite) · Docker Compose.

## Запуск
    cp .env.example .env
    docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
Приложение: http://localhost:8080 — администратор из `.env` (по умолчанию `admin` / `admin12345`, смените пароль).
Админ создаёт пользователей через меню → «Администрирование» (или Django Admin: /admin/).

## Appels audio (TURN)
Les appels utilisent WebRTC. Un relais **coturn** est fourni (profil Docker `turn`) pour les réseaux
qui bloquent l'UDP/STUN. `.deploy.sh` génère les identifiants dans `.env` et démarre le relais.
Pare-feu à ouvrir : `3478/tcp`, `3478/udp`, `5349/tcp`, `49160-49200/udp`.

## Déploiement production — https://chat.djengoo.com
L'application rejoint le réseau Docker partagé `djengoo-network` et le gateway `central_nginx`
(route `deploy/chat.conf` → `messenger-web:80`).

Sur le serveur :
    cd chat
    ./.deploy.sh
Le script synchronise le dépôt, construit les images, recrée les conteneurs, installe la route
du gateway puis vérifie `https://chat.djengoo.com`.

En local (accès direct http://localhost:8080) :
    docker network create djengoo-network   # une seule fois
    docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build

## Développement sans Docker
    cd backend && pip install -r requirements.txt && python manage.py migrate && daphne config.asgi:application
    cd frontend && npm install && npm run dev      # http://localhost:5173
## Тесты
    cd backend && python manage.py test            # 39 тестов

## Возможности
- профиль: аватар (загрузка), отображаемое имя и био;
- переписка с любым пользователем — не обязательно быть другом или быть в сети;
- ответ на конкретное сообщение, удаление «у себя» / «у всех», блокировка пользователя;
- отправка файлов перетаскиванием (drag & drop) и вставкой из буфера, голосовые сообщения;
- группы: создание, добавление/удаление участников, переименование (создатель), выход;
- аудиозвонки WebRTC + relais TURN (coturn), входящий/исходящий, микрофон, завершение;
- голосовые сообщения автоматически конвертируются в M4A/AAC (ffmpeg) для совместимости с iPhone;
- оформление в духе Telegram: тёмная тема по умолчанию, обои с рисунком, панель навигации, профиль, поиск по чату.

## Состав
- `backend/` — Django-проект (`chat`: модели, services, REST, WebSocket, тесты)
- `frontend/` — React-клиент
- `docs/uml/*.puml` и `docs/uml/png/` — UML-диаграммы (PlantUML), `docs/screenshots/` — скриншоты
- `docs/report.docx` — отчёт (при открытии в Word согласитесь обновить поля — построится «Содержание»)

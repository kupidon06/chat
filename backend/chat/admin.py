from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import Connection, Friendship, Message, User

admin.site.register(User, UserAdmin)
admin.site.register(Friendship)
admin.site.register(Connection)
admin.site.register(Message)

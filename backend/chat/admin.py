from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import (Connection, Friendship, Group, GroupMember, GroupMessage, Message,
                     Report, User)

admin.site.register(User, UserAdmin)
admin.site.register(Friendship)
admin.site.register(Connection)
admin.site.register(Message)
admin.site.register(Group)
admin.site.register(GroupMember)
admin.site.register(GroupMessage)
admin.site.register(Report)

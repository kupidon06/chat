from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("admin/users", views.AdminUserViewSet, basename="admin-users")

urlpatterns = [
    path("auth/login/", views.LoginView.as_view()),
    path("auth/logout/", views.LogoutView.as_view()),
    path("me/", views.MeView.as_view()),
    path("me/avatar/", views.AvatarView.as_view()),
    path("users/<int:pk>/avatar/", views.AvatarView.as_view()),
    path("users/", views.UserSearchView.as_view()),
    path("friends/", views.FriendsView.as_view()),
    path("friends/<int:pk>/", views.FriendDetailView.as_view()),
    path("chats/", views.ChatsView.as_view()),
    path("blocks/", views.BlocksView.as_view()),
    path("blocks/<int:pk>/", views.BlockDetailView.as_view()),
    path("connections/", views.ConnectionsView.as_view()),
    path("connections/<int:pk>/close/", views.ConnectionCloseView.as_view()),
    path("messages/", views.MessagesView.as_view()),
    path("messages/read/", views.ReadView.as_view()),
    path("link-preview/", views.LinkPreviewView.as_view()),
    path("messages/<int:pk>/", views.MessageDetailView.as_view()),
    path("messages/<int:pk>/file/", views.MessageFileView.as_view()),
    path("", include(router.urls)),
]

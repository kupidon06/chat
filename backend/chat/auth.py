from rest_framework.authentication import TokenAuthentication


class QueryTokenAuthentication(TokenAuthentication):
    """En-tête `Authorization: Token …` ou paramètre `?token=…` (balises <img>/<audio> qui ne peuvent pas envoyer d'en-tête)."""

    def authenticate(self, request):
        result = super().authenticate(request)
        if result:
            return result
        token = request.query_params.get("token")
        return self.authenticate_credentials(token) if token else None

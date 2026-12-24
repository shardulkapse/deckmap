import jwt
from django.conf import settings
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import APIException, AuthenticationFailed

from .models import User

# Shared by every request so that Clerk's keys are cached (for 5 minutes).
# Requests queue behind a fetch, so give up well before the default 30 seconds.
jwks_client = jwt.PyJWKClient(settings.CLERK_JWKS_URL, timeout=5)


class ClerkUnavailable(APIException):
    status_code = 503
    default_detail = "Sign-in can't be checked right now. Try again shortly."
    default_code = "clerk_unavailable"


class ClerkAuthentication(BaseAuthentication):
    """Identifies the user from the Clerk session token in the Authorization header."""

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if not parts or parts[0].lower() != b"bearer":
            return None  # Anonymous. The view's permissions decide what happens.
        if len(parts) != 2:
            raise AuthenticationFailed("Invalid token.")

        claims = self.verify(parts[1])
        user, _ = User.objects.get_or_create(clerk_user_id=claims["sub"])
        return user, None

    def authenticate_header(self, request):
        # Without this, DRF answers 403 instead of 401 when sign-in is missing.
        return "Bearer"

    def verify(self, token):
        try:
            claims = jwt.decode(
                token,
                jwks_client.get_signing_key_from_jwt(token),
                # Fixed here because the token's own header can't be trusted.
                algorithms=["RS256"],
                leeway=5,
                # PyJWT skips the check for any claim that is missing.
                options={"require": ["exp", "nbf", "sub", "azp"]},
            )
        except (jwt.PyJWKClientConnectionError, jwt.PyJWKSetError) as error:
            # Our problem, not the token's: a 401 would look like being signed out.
            raise ClerkUnavailable from error
        except (jwt.InvalidTokenError, jwt.PyJWKClientError) as error:
            raise AuthenticationFailed("Invalid token.") from error

        # azp is the site the token was issued to.
        if claims["azp"] not in settings.CORS_ALLOWED_ORIGINS:
            raise AuthenticationFailed("Invalid token.")
        return claims

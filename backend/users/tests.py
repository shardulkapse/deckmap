import time
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory
from rest_framework.views import APIView


class UserModelTests(TestCase):
    def test_the_same_clerk_user_cannot_be_added_twice(self):
        User = get_user_model()
        User.objects.create(clerk_user_id="user_a")
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create(clerk_user_id="user_a")

    def test_no_password_or_email_is_stored(self):
        columns = {field.column for field in get_user_model()._meta.fields}
        self.assertEqual(columns, {"id", "clerk_user_id", "created_at"})


class WhoAmI(APIView):
    """Sets no authentication or permissions, so it tests the project defaults."""

    def post(self, request):
        return Response({"user": request.user.clerk_user_id})


@override_settings(CORS_ALLOWED_ORIGINS=["https://deckmap.test"])
class ClerkAuthenticationTests(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.clerk_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public_key = jwt.algorithms.RSAAlgorithm.to_jwk(
            cls.clerk_key.public_key(), as_dict=True
        )
        cls.key_set = {"keys": [{**public_key, "kid": "key_1", "use": "sig"}]}

    def setUp(self):
        # A new client each time, so no test sees keys cached by another.
        client = jwt.PyJWKClient("https://clerk.test/.well-known/jwks.json")
        self.fetch = self.enterContext(
            patch.object(client, "fetch_data", return_value=self.key_set)
        )
        self.enterContext(patch("users.authentication.jwks_client", client))

    def token(self, key=None, algorithm="RS256", kid="key_1", **changes):
        """A valid token, apart from the changes. A claim set to None is left out."""
        now = int(time.time())
        claims = {
            "sub": "user_a",
            "azp": "https://deckmap.test",
            "iat": now,
            "nbf": now - 10,
            "exp": now + 60,
            **changes,
        }
        claims = {name: value for name, value in claims.items() if value is not None}
        if algorithm == "RS256":
            key = key or self.clerk_key
        return jwt.encode(claims, key, algorithm=algorithm, headers={"kid": kid})

    def send(self, authorization=None, body=None):
        headers = {"Authorization": authorization} if authorization else {}
        request = APIRequestFactory().post("/", body, format="json", headers=headers)
        return WhoAmI.as_view()(request)

    def assert_rejected(self, authorization):
        response = self.send(authorization)
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response["WWW-Authenticate"], "Bearer")
        self.assertFalse(get_user_model().objects.exists())

    def test_a_valid_token_creates_the_user_once(self):
        for _ in range(2):
            response = self.send(f"Bearer {self.token()}")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data, {"user": "user_a"})
        self.assertEqual(get_user_model().objects.count(), 1)

    def test_a_user_id_in_the_body_is_ignored(self):
        body = {"sub": "user_b", "clerk_user_id": "user_b"}
        response = self.send(f"Bearer {self.token()}", body)
        self.assertEqual(response.data, {"user": "user_a"})

    def test_a_missing_or_malformed_header_is_rejected(self):
        for header in (None, "Basic abc", "Bearer", "Bearer a b", "Bearer junk"):
            with self.subTest(header=header):
                self.assert_rejected(header)

    def test_a_forged_token_is_rejected(self):
        forged = {
            "signed with another key": self.token(key=self.other_key),
            "unknown key ID": self.token(key=self.other_key, kid="key_2"),
            "wrong algorithm": self.token(key="s" * 32, algorithm="HS256"),
            "unsigned": self.token(algorithm="none"),
        }
        for name, token in forged.items():
            with self.subTest(name):
                self.assert_rejected(f"Bearer {token}")

    def test_a_token_outside_its_valid_time_is_rejected(self):
        now = int(time.time())
        self.assert_rejected(f"Bearer {self.token(exp=now - 60)}")
        self.assert_rejected(f"Bearer {self.token(nbf=now + 60)}")

    def test_a_token_for_another_site_is_rejected(self):
        self.assert_rejected(f"Bearer {self.token(azp='https://evil.test')}")

    def test_a_token_missing_a_required_claim_is_rejected(self):
        for claim in ("exp", "nbf", "sub", "azp"):
            with self.subTest(claim=claim):
                self.assert_rejected(f"Bearer {self.token(**{claim: None})}")

    def test_clerk_being_unreachable_is_not_reported_as_signed_out(self):
        self.fetch.side_effect = jwt.PyJWKClientConnectionError("timed out")
        response = self.send(f"Bearer {self.token()}")
        self.assertEqual(response.status_code, 503)

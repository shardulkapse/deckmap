from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase


class UserModelTests(TestCase):
    def test_the_same_clerk_user_cannot_be_added_twice(self):
        User = get_user_model()
        User.objects.create(clerk_user_id="user_a")
        with self.assertRaises(IntegrityError), transaction.atomic():
            User.objects.create(clerk_user_id="user_a")

    def test_no_password_or_email_is_stored(self):
        columns = {field.column for field in get_user_model()._meta.fields}
        self.assertEqual(columns, {"id", "clerk_user_id", "created_at"})

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models


class User(AbstractBaseUser):
    """A person who has signed in with Clerk. Clerk holds everything else."""

    # AbstractBaseUser adds these two columns. Setting them to None removes them:
    # Clerk owns passwords and sign-in history, so we never store either.
    password = None
    last_login = None

    clerk_user_id = models.CharField(max_length=255, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = BaseUserManager()

    USERNAME_FIELD = "clerk_user_id"

    class Meta:
        db_table = "users"

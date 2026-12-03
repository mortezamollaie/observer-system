import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app.core import startup


def settings(**overrides):
    values = {
        "admin_email": "admin@example.org",
        "admin_password": "a-real-admin-password-123",
        "secret_key": "k" * 40,
        "database_url": "postgresql+psycopg://observer:s3cret@postgres:5432/observer",
        "access_token_expire_minutes": 30,
    }
    return SimpleNamespace(**{**values, **overrides})


class StartupSettingsTests(unittest.TestCase):
    def test_own_values_are_accepted(self):
        with patch.object(startup, "get_fernet"):
            startup.validate_startup_settings(settings())

    def test_example_values_are_rejected_even_when_long_enough(self):
        cases = {
            "admin_password": "replace-with-at-least-16-random-characters",
            "secret_key": "replace-with-a-long-random-secret",
            "database_url": "postgresql+psycopg://u:replace-with-a-strong-password@postgres:5432/db",
        }
        cases["database_url_default"] = "postgresql+psycopg://backup_observer:change-me@postgres:5432/backup_observer"
        for field, value in cases.items():
            with self.subTest(field=field), patch.object(startup, "get_fernet"), self.assertRaises(RuntimeError):
                startup.validate_startup_settings(settings(**{field.removesuffix("_default"): value}))


if __name__ == "__main__":
    unittest.main()

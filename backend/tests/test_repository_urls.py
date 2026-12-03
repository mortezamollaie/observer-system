import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from app.api.routes.project_pools.repositories import list_repository_options
from app.services.project_pools.repository_urls import public_repository_url


class PublicRepositoryUrlTests(unittest.TestCase):
    def test_credentials_are_removed_and_the_rest_is_kept(self):
        cases = {
            "https://oauth2:ghp_secret@github.com/acme/app.git": "https://github.com/acme/app.git",
            "https://user@gitea.example.test:3000/acme/app.git?ref=main": "https://gitea.example.test:3000/acme/app.git?ref=main",
            "https://token@[2001:db8::1]/acme/app.git": "https://[2001:db8::1]/acme/app.git",
            "https://github.com/acme/app.git": "https://github.com/acme/app.git",
        }
        for url, expected in cases.items():
            with self.subTest(url=url):
                self.assertEqual(public_repository_url(url), expected)

    def test_unparseable_urls_are_hidden(self):
        self.assertEqual(public_repository_url("https://user:pass@host:notaport/app.git"), "")

    def test_repository_options_never_include_credentials(self):
        database = Mock()
        database.scalars.return_value.all.return_value = [
            SimpleNamespace(id=1, title="App", url="https://oauth2:ghp_secret@github.com/acme/app.git"),
        ]
        options = list_repository_options(SimpleNamespace(id=7, is_admin=False), database)
        self.assertEqual(options[0].url, "https://github.com/acme/app.git")
        self.assertNotIn("ghp_secret", str(options))


if __name__ == "__main__":
    unittest.main()

import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from app.api.routes.commands.common import ensure_steps_are_not_deployed


class StepDeploymentLinkTests(unittest.TestCase):
    def test_steps_run_by_an_active_rule_cannot_be_archived(self):
        database = Mock()
        database.scalar.return_value = "Production deploy"
        with self.assertRaises(HTTPException) as caught:
            ensure_steps_are_not_deployed(database, 12, [5])
        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("Production deploy", caught.exception.detail)

    def test_unlinked_steps_and_empty_removals_are_allowed(self):
        database = Mock()
        database.scalar.return_value = None
        ensure_steps_are_not_deployed(database, 12, [5])
        ensure_steps_are_not_deployed(database, 12, [])
        database.scalar.assert_called_once()


if __name__ == "__main__":
    unittest.main()

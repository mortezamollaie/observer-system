import json
import unittest
from urllib.parse import urlencode

from app.services.deployments.webhook_payloads import webhook_json_text


class WebhookPayloadTests(unittest.TestCase):
    def test_json_bodies_are_read_as_is(self):
        self.assertEqual(webhook_json_text(b'{"ref": "refs/heads/main"}', "application/json"), '{"ref": "refs/heads/main"}')

    def test_form_encoded_bodies_use_the_payload_field(self):
        document = {"ref": "refs/heads/main", "message": "a+b & c=d ü"}
        body = urlencode({"payload": json.dumps(document)}).encode("ascii")
        self.assertEqual(json.loads(webhook_json_text(body, "application/x-www-form-urlencoded")), document)

    def test_form_bodies_without_one_payload_field_are_rejected_as_invalid_json(self):
        for body in (b"other=1", b"payload=1&payload=2"):
            with self.subTest(body=body), self.assertRaises(json.JSONDecodeError):
                json.loads(webhook_json_text(body, "application/x-www-form-urlencoded"))


if __name__ == "__main__":
    unittest.main()

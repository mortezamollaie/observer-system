import socket
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app.services.telegram import api


class FakeConnection:
    fail_on = ""

    def __init__(self, *args, **kwargs):
        pass

    def set_tunnel(self, host, port):
        pass

    def connect(self):
        if self.fail_on == "connect":
            raise ConnectionRefusedError()

    def request(self, *args, **kwargs):
        pass

    def getresponse(self):
        if self.fail_on == "response":
            raise socket.timeout()
        return SimpleNamespace(status=200, read=lambda size: b'{"ok": true}')

    def close(self):
        pass


class TelegramRequestTests(unittest.TestCase):
    def _post(self, fail_on):
        with patch.object(FakeConnection, "fail_on", fail_on), patch.object(api.http.client, "HTTPSConnection", FakeConnection):
            return api.post_through_proxy(1080, "api.telegram.org", "/botTOKEN/sendMessage", b"{}")

    def test_connection_failures_are_safe_to_retry(self):
        self.assertEqual(self._post("connect")[3], False)

    def test_a_missing_answer_after_sending_is_reported_as_uncertain(self):
        status, _, message, uncertain = self._post("response")
        self.assertIsNone(status)
        self.assertTrue(uncertain)
        self.assertNotIn("TOKEN", message)

    def test_answers_are_returned(self):
        self.assertEqual(self._post(""), (200, {"ok": True}, "", False))

    def test_uncertain_sends_are_not_repeated_through_another_node(self):
        nodes = [SimpleNamespace(id=1, name="a", latency_ms=10, outbound_json_encrypted="x"), SimpleNamespace(id=2, name="b", latency_ms=20, outbound_json_encrypted="y")]
        with (
            patch.object(api, "_healthy_nodes", return_value=nodes),
            patch.object(api, "decrypt_credential", side_effect=lambda value: value),
            patch.object(api, "_request_through_node", return_value=(None, None, "No answer.", True)) as request,
        ):
            result = api.telegram_api_request(None, "token", "sendMessage", {})
        self.assertTrue(result.delivery_uncertain)
        self.assertEqual(request.call_count, 1)


if __name__ == "__main__":
    unittest.main()

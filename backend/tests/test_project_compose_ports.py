"""Regression coverage for Compose host-port detection and domain routing."""

import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

from app.api.routes.project_pools import domain_binding as routes
from app.services.project_pools import domain_binding as binding
from app.services.project_pools import environment_nginx as environments
from app.services.project_pools import project_runtime as folders


def listener(address="0.0.0.0", port=8020, source="container", **extra):
    values = dict(port=port, bind_address=address, protocol="TCP", source=source)
    values.update(extra)
    return values


def project_folder(**extra):
    values = dict(
        id=1, public_id="compose-test", project_name="djshop", server_id=1,
        build_root="/srv/projects", folder_path="/srv/projects/djshop",
        pulled_at=datetime.now(timezone.utc), cleaned_at=None,
        ports_checked_at=None, port_scan_warning="", detected_ports=[],
    )
    values.update(extra)
    return SimpleNamespace(**values)


class ComposePortRoutingTests(unittest.TestCase):
    def test_host_address_resolution(self):
        cases = [
            (listener("0.0.0.0"), "127.0.0.1"),
            (listener("::"), "::1"),
            (listener("127.0.0.1", source="process"), "127.0.0.1"),
            (listener("::1", source="process"), "::1"),
            (listener("192.0.2.20"), "192.0.2.20"),
            (listener("2001:db8::20"), "2001:db8::20"),
            (listener("0.0.0.0", source="process"), None),
            (listener("192.0.2.20", source="process"), None),
            (listener("*"), None),
            (listener("fe80::1%eth0"), None),
            (listener("224.0.0.1"), None),
            (listener("127.0.0.1", protocol="UDP"), None),
            (listener(port=0), None),
            (listener(port=65536), None),
            (listener(port="bad"), None),
            (listener("localhost; injected"), None),
        ]
        for record, expected in cases:
            with self.subTest(record=record):
                self.assertEqual(binding.project_port_upstream(record), expected)

    def test_domain_routes_to_the_published_host_port_after_live_inspection(self):
        folder = project_folder(detected_ports=[listener(port=9999)])
        server, domain, client = Mock(), SimpleNamespace(domain="preview.example.com"), Mock()
        ports = [listener("::"), listener("0.0.0.0"), listener(port=8021)]
        with patch.object(binding, "detect_remote_project_ports", return_value=(ports, "")) as scan, \
             patch.object(binding, "connect_environment_server", return_value=client), \
             patch.object(binding, "check_host_proxy"), \
             patch.object(binding, "install_nginx_site") as install, \
             patch.object(binding, "run_environment_script", return_value="Certificate installed"):
            binding.configure_project_domain(server, folder, domain, 8020)
        scan.assert_called_once_with(server, folder)
        install.assert_called_once_with(client, folder, domain.domain, 8020, owner_type="project", upstream_host="127.0.0.1")
        client.close.assert_called_once()

    def test_ipv6_only_publication_uses_ipv6_loopback(self):
        with patch.object(binding, "detect_remote_project_ports", return_value=([listener("::")], "")), \
             patch.object(binding, "connect_environment_server", return_value=Mock()), \
             patch.object(binding, "check_host_proxy"), \
             patch.object(binding, "install_nginx_site") as install, \
             patch.object(binding, "run_environment_script", return_value=""):
            binding.configure_project_domain(Mock(), project_folder(), SimpleNamespace(domain="preview.example.com"), 8020)
        self.assertEqual(install.call_args.kwargs["upstream_host"], "::1")

    def test_disappeared_port_does_not_install_a_route(self):
        with patch.object(binding, "detect_remote_project_ports", return_value=([listener(port=8021)], "")), \
             patch.object(binding, "connect_environment_server") as connect, \
             patch.object(binding, "install_nginx_site") as install:
            with self.assertRaisesRegex(binding.ProjectDomainSetupError, "no longer available"):
                binding.configure_project_domain(Mock(), project_folder(), SimpleNamespace(domain="preview.example.com"), 8020)
        connect.assert_not_called()
        install.assert_not_called()

    def test_nginx_formats_ipv6_and_preserves_environment_default(self):
        for upstream_host, expected in [("::1", "[::1]:8020"), ("192.0.2.20", "192.0.2.20:8020"), (None, "127.0.0.1:8020")]:
            with self.subTest(upstream_host=upstream_host), patch.object(environments, "run_environment_script") as run:
                kwargs = {} if upstream_host is None else {"upstream_host": upstream_host}
                environments.install_nginx_site(Mock(), project_folder(), "preview.example.com", 8020, **kwargs)
                self.assertIn(f"proxy_pass http://{expected};", run.call_args.args[1])

    def test_invalid_nginx_upstream_cannot_inject_configuration(self):
        with patch.object(environments, "run_environment_script") as run:
            for address in ["127.0.0.1; injected", "0.0.0.0", "::", "fe80::1%eth0"]:
                with self.subTest(address=address), self.assertRaises(ValueError):
                    environments.install_nginx_site(Mock(), project_folder(), "preview.example.com", 8020, upstream_host=address)
        run.assert_not_called()


class ComposePortDetectionTests(unittest.TestCase):
    def test_compose_services_keep_host_and_container_ports_separate(self):
        output = "\n".join([
            "PORT\tTCP\t8020\t0.0.0.0\tdocker-proxy\tprocess",
            "PORT\t8000/tcp\t8020\t0.0.0.0\tapp\tcontainer",
            "PORT\t8000/tcp\t8020\t::\tapp\tcontainer",
            "PORT\t5432/tcp\t8021\t0.0.0.0\tdb\tcontainer",
            "PORT\t5432/tcp\t8021\t::\tdb\tcontainer",
            "PORT\t8000/tcp\t8020\t0.0.0.0\tapp\tcontainer",
            "PORT\t53/udp\t8053\t0.0.0.0\tdns\tcontainer",
            "PORT\t70000/tcp\t8090\t0.0.0.0\tinvalid\tcontainer",
        ])
        with patch.object(folders, "connect_build_server", return_value=Mock()), \
             patch.object(folders, "run_build_script", return_value=output) as run:
            ports, warning = folders.detect_remote_project_ports(Mock(), project_folder())
        self.assertEqual(warning, "")
        self.assertEqual(len(ports), 4)
        self.assertEqual({item["port"] for item in ports}, {8020, 8021})
        self.assertEqual({item["service"] for item in ports}, {"app", "db"})
        self.assertTrue(all(item["container_port"] == (8000 if item["port"] == 8020 else 5432) for item in ports))
        script = run.call_args.args[1]
        self.assertIn('com.docker.compose.project.working_dir=$target', script)
        self.assertIn('observer.project-pool-folder=$expected', script)
        self.assertIn('com.docker.compose.service', script)
        self.assertIn('"$(cat -- "$marker")" = "$expected"', script)

    def test_invalid_project_path_is_rejected_before_ssh(self):
        with patch.object(folders, "connect_build_server") as connect:
            with self.assertRaises(RuntimeError):
                folders.detect_remote_project_ports(Mock(), project_folder(folder_path="/srv/unrelated"))
        connect.assert_not_called()

    def test_cached_public_compose_ports_are_selectable_without_redeploying_project(self):
        folder = project_folder(detected_ports=[
            listener("::", service="Docker"), listener("0.0.0.0", service="Docker"),
            listener("0.0.0.0", port=9000, source="process"),
        ])
        server = SimpleNamespace(id=1, name="Dev server", address="192.0.2.20")
        database = Mock()
        database.scalar.side_effect = [folder, server]
        database.scalars.return_value.all.side_effect = [[], []]
        with patch.object(routes, "require_server_access"):
            result = routes.get_project_domain_step(folder.public_id, SimpleNamespace(is_admin=True), database)
        self.assertEqual([(item["port"], item["upstream_host"], item["eligible"]) for item in result.ports], [
            (8020, "127.0.0.1", True), (8020, "::1", True), (9000, "", False),
        ])


if __name__ == "__main__":
    unittest.main()

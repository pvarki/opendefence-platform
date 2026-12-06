import json
import re
import subprocess
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]
OVERLAYS = ("local", "cloud")


def render(overlay):
    manifest = subprocess.run(
        ["kubectl", "kustomize", "--enable-helm", f"k8s/monitoring-alloy/overlays/{overlay}"],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    result = subprocess.run(
        ["yq", "eval-all", "-o=json", "[.]", "-"],
        input=manifest.stdout,
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout)


def component(config, kind, name):
    match = re.search(rf'(?m)^{re.escape(kind)} "{re.escape(name)}" \{{(.*?)^\}}', config, re.DOTALL)
    if match is None:
        raise AssertionError(f"Missing Alloy component {kind}.{name}")
    return match.group(1)


class AlloyManifestTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifests = {overlay: render(overlay) for overlay in OVERLAYS}

    def test_collection_is_node_scoped_and_host_network_has_cluster_dns(self):
        for overlay, resources in self.manifests.items():
            with self.subTest(overlay=overlay):
                workloads = [r for r in resources if r["metadata"]["name"] == "opendefence-alloy"]
                daemonset = next(r for r in workloads if r["kind"] == "DaemonSet")
                self.assertFalse(any(r["kind"] == "Deployment" for r in workloads))
                pod = daemonset["spec"]["template"]["spec"]
                alloy = next(c for c in pod["containers"] if c["name"] == "alloy")
                node = next(e for e in alloy["env"] if e["name"] == "NODE_NAME")
                self.assertEqual(node["valueFrom"]["fieldRef"]["fieldPath"], "spec.nodeName")
                self.assertTrue(pod["hostNetwork"])
                self.assertEqual(pod["dnsPolicy"], "ClusterFirstWithHostNet")
                self.assertIn("--stability.level=public-preview", alloy["args"])
                self.assertIn("--server.http.listen-addr=127.0.0.1:12345", alloy["args"])
                config = next(r for r in workloads if r["kind"] == "ConfigMap")["data"]["config.alloy"]
                discovery = component(config, "discovery.kubernetes", "pods")
                self.assertRegex(discovery, r'selectors\s*\{\s*role\s*=\s*"pod"')
                self.assertRegex(discovery, r'field\s*=\s*"spec\.nodeName=" \+ sys\.env\("NODE_NAME"\)')

    def test_logs_reach_both_loki_and_the_local_ama_endpoint(self):
        for overlay, resources in self.manifests.items():
            with self.subTest(overlay=overlay):
                config = next(
                    r for r in resources if r["kind"] == "ConfigMap" and r["metadata"]["name"] == "opendefence-alloy"
                )["data"]["config.alloy"]
                source = component(config, "loki.source.kubernetes", "pod_logs")
                self.assertRegex(source, r"forward_to\s*=\s*\[[^\]]*loki\.process\.pod_logs\.receiver")
                self.assertRegex(source, r"forward_to\s*=\s*\[[^\]]*otelcol\.receiver\.loki\.to_otel\.receiver")
                self.assertIn("loki.write.default.receiver", component(config, "loki.process", "pod_logs"))
                self.assertIn("otelcol.exporter.otlphttp.ama.input", component(config, "otelcol.receiver.loki", "to_otel"))
                self.assertIn('endpoint = "http://127.0.0.1:4320"', component(config, "otelcol.exporter.otlphttp", "ama"))


if __name__ == "__main__":
    unittest.main()

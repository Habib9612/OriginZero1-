import sys
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app
from security import is_private_or_restricted_ip, validate_and_sanitize_url

client = TestClient(app)
TEST_TOKEN = "oz-test-internal-token-9f8e7d6c5b4a"


def test_health_reports_pure_html_mode_and_real_engines():
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["service"] == "originzero-python-engine"
    assert data["mode"] == "pure_html_extraction"
    assert data["egress_enabled"] is False
    assert "crawl4ai" not in data["engines"]
    assert "scrapling" not in data["engines"]
    assert "trafilatura" in data["engines"]


def test_ssrf_blocking_covers_ipv4_ipv6_and_suffixes():
    for addr in (
        "127.0.0.1",
        "169.254.169.254",
        "10.0.0.1",
        "100.64.0.1",
        "192.0.0.1",
        "198.18.0.1",
        "::1",
        "::ffff:127.0.0.1",
        "2001:0000::1",
        "2002:7f00:0001::",
        "fc00::1",
        "fe80::1",
        "ff02::1",
    ):
        assert is_private_or_restricted_ip(addr) is True, f"expected blocked: {addr}"

    assert is_private_or_restricted_ip("93.184.216.34") is False

    for bad_url in (
        "http://127.0.0.1/secret",
        "http://169.254.169.254/latest/meta-data/",
        "http://service.localhost/admin",
        "http://1.0.0.127.in-addr.arpa/",
        "http://user:pass@example.com/",
        "file:///etc/passwd",
    ):
        with pytest.raises(Exception):
            validate_and_sanitize_url(bad_url)


def test_auth_fails_closed_when_token_unset(monkeypatch):
    monkeypatch.delenv("PYTHON_SERVICE_TOKEN", raising=False)
    res = client.post(
        "/v1/extract-html",
        json={"url": "https://example.com", "html": "<html><body>Hello</body></html>"},
    )
    assert res.status_code == 503


def test_auth_rejects_missing_or_invalid_token(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    res_missing = client.post(
        "/v1/extract-html",
        json={"url": "https://example.com", "html": "<html><body>Hello</body></html>"},
    )
    assert res_missing.status_code == 401

    res_wrong = client.post(
        "/v1/extract-html",
        headers={"X-OriginZero-Python-Token": "wrong-token"},
        json={"url": "https://example.com", "html": "<html><body>Hello</body></html>"},
    )
    assert res_wrong.status_code == 401


def test_legacy_url_extract_endpoint_is_disabled(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    res = client.post(
        "/v1/extract",
        headers={"X-OriginZero-Python-Token": TEST_TOKEN},
        json={"url": "https://example.com"},
    )
    assert res.status_code == 410


def test_extract_html_succeeds_on_valid_article(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    article_html = """
    <html>
      <head><title>OriginZero Pure Extraction</title></head>
      <body>
        <article>
          <h1>OriginZero Pure Extraction</h1>
          <p>OriginZero fetches all remote pages exclusively through its pinned Node.js HTTP layer
          and submits bounded HTML snapshots to the internal Python worker for optional content extraction.</p>
          <p>This architecture guarantees that third-party parsers cannot bypass network controls,
          DNS pinning, redirect validation, or response byte limits under any circumstances.</p>
        </article>
      </body>
    </html>
    """
    res = client.post(
        "/v1/extract-html",
        headers={"X-OriginZero-Python-Token": TEST_TOKEN},
        json={"url": "https://example.com/article", "html": article_html, "engine": "trafilatura"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "success"
    assert body["engine"] == "trafilatura"
    assert body["metadata"]["word_count"] > 20


def test_extract_html_returns_error_status_on_empty_html(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    res = client.post(
        "/v1/extract-html",
        headers={"X-OriginZero-Python-Token": TEST_TOKEN},
        json={"url": "https://example.com/empty", "html": "   "},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "error"
    assert body["metadata"]["word_count"] == 0


def test_extract_html_rejects_oversized_payload(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    monkeypatch.setenv("PYTHON_MAX_HTML_BYTES", str(64 * 1024))
    oversized = "<html><body>" + ("a" * (70 * 1024)) + "</body></html>"
    res = client.post(
        "/v1/extract-html",
        headers={"X-OriginZero-Python-Token": TEST_TOKEN},
        json={"url": "https://example.com/big", "html": oversized},
    )
    assert res.status_code == 413


def test_extract_html_rejects_removed_stub_engines(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    for stub in ("crawl4ai", "scrapling"):
        res = client.post(
            "/v1/extract-html",
            headers={"X-OriginZero-Python-Token": TEST_TOKEN},
            json={"url": "https://example.com", "html": "<p>test</p>", "engine": stub},
        )
        assert res.status_code == 400


def test_synthesize_dataset_requires_valid_token(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    payload = {
        "mode": "instruction_augmentation",
        "count": 2,
        "seeds": [{"prompt": "What is OriginZero?", "completion": "An intelligence platform."}],
    }
    res_missing = client.post("/v1/synthesize-dataset", json=payload)
    assert res_missing.status_code == 401

    res_wrong = client.post(
        "/v1/synthesize-dataset",
        headers={"X-OriginZero-Python-Token": "wrong-token"},
        json=payload,
    )
    assert res_wrong.status_code == 401


def test_synthesize_dataset_modes_return_records_with_zero_egress(monkeypatch):
    monkeypatch.setenv("PYTHON_SERVICE_TOKEN", TEST_TOKEN)
    seeds = [
        {
            "prompt": "How does OriginZero isolate tenant data?",
            "completion": "Every query is tenant-scoped and credentials are encrypted with AES-256-GCM.",
            "context": "Security controls section 1.",
        }
    ]
    for mode in ("instruction_augmentation", "hard_negative_mining", "claim_backed_qa"):
        res = client.post(
            "/v1/synthesize-dataset",
            headers={"X-OriginZero-Python-Token": TEST_TOKEN},
            json={"mode": mode, "count": 3, "dataset_name": "Sec QA", "seeds": seeds},
        )
        assert res.status_code == 200, f"mode {mode} failed: {res.text}"
        body = res.json()
        assert body["egress_enabled"] is False
        assert len(body["records"]) == 3
        assert all(r["prompt"] and r["completion"] for r in body["records"])


def test_synthesizer_distilabel_flag_and_clean_fallback(monkeypatch):
    import types
    import synthesizer

    monkeypatch.delenv("ORIGINZERO_DISTILABEL", raising=False)
    res_off = synthesizer.synthesize_dataset(mode="instruction_augmentation", count=1)
    assert res_off["engine"] == "distilabel-local-deterministic"
    assert synthesizer.try_import_distilabel() is None

    # Even with flag on, missing package falls back cleanly to local deterministic engine
    monkeypatch.setenv("ORIGINZERO_DISTILABEL", "true")
    monkeypatch.setitem(sys.modules, "distilabel", None)
    res_absent = synthesizer.synthesize_dataset(mode="claim_backed_qa", count=1)
    assert res_absent["engine"] == "distilabel-local-deterministic"

    # When flag is true and package is importable, real distilabel engine is selected
    monkeypatch.setitem(sys.modules, "distilabel", types.ModuleType("distilabel"))
    res_present = synthesizer.synthesize_dataset(mode="hard_negative_mining", count=1)
    assert res_present["engine"] == "distilabel"


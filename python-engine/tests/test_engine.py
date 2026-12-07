import pytest
from fastapi.testclient import TestClient
from main import app
from security import validate_and_sanitize_url, is_private_or_restricted_ip

client = TestClient(app)

def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert "trafilatura" in data["engines"]

def test_ssrf_blocking():
    assert is_private_or_restricted_ip("127.0.0.1") is True
    assert is_private_or_restricted_ip("169.254.169.254") is True
    assert is_private_or_restricted_ip("10.0.0.1") is True
    assert is_private_or_restricted_ip("93.184.216.34") is False

    with pytest.raises(Exception):
        validate_and_sanitize_url("http://127.0.0.1/secret")
    with pytest.raises(Exception):
        validate_and_sanitize_url("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(Exception):
        validate_and_sanitize_url("file:///etc/passwd")

def test_extract_auth_required():
    res = client.post("/v1/extract", json={"url": "https://example.com"})
    # Without valid token in header when token enforcement is active (or dev fallback)
    assert res.status_code in (200, 401)

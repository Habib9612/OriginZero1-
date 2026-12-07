import hmac
import ipaddress
import os
from urllib.parse import urlparse
from fastapi import HTTPException, Security, status
from fastapi.security import APIKeyHeader

API_KEY_HEADER = APIKeyHeader(name="X-OriginZero-Python-Token", auto_error=False)

DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024
MIN_MAX_HTML_BYTES = 64 * 1024
HARD_MAX_HTML_BYTES = 5 * 1024 * 1024

PRIVATE_IPV4_NETWORKS = [
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.0.0.0/24"),
    ipaddress.ip_network("192.0.2.0/24"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("198.18.0.0/15"),
    ipaddress.ip_network("198.51.100.0/24"),
    ipaddress.ip_network("203.0.113.0/24"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("240.0.0.0/4"),
]

PRIVATE_IPV6_NETWORKS = [
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("::/128"),
    ipaddress.ip_network("64:ff9b::/96"),
    ipaddress.ip_network("2001::/32"),       # Teredo tunneling
    ipaddress.ip_network("2001:db8::/32"),   # Documentation
    ipaddress.ip_network("2002::/16"),       # 6to4 transition
    ipaddress.ip_network("fc00::/7"),        # Unique local addresses
    ipaddress.ip_network("fe80::/10"),       # Link-local
    ipaddress.ip_network("ff00::/8"),        # Multicast
]

BLOCKED_HOSTNAMES = {
    "localhost",
    "metadata.google.internal",
    "metadata",
    "internal",
    "instance-data",
}

BLOCKED_SUFFIXES = (
    ".internal",
    ".local",
    ".localhost",
    ".arpa",
)


def get_max_html_bytes() -> int:
    raw = (os.getenv("PYTHON_MAX_HTML_BYTES") or "").strip()
    if not raw:
        return DEFAULT_MAX_HTML_BYTES
    try:
        parsed = int(raw)
    except ValueError:
        return DEFAULT_MAX_HTML_BYTES
    return max(MIN_MAX_HTML_BYTES, min(HARD_MAX_HTML_BYTES, parsed))


def allow_loopback_metadata_urls() -> bool:
    return (os.getenv("PYTHON_ALLOW_LOOPBACK_URLS") or "").strip().lower() in ("1", "true", "yes")


def is_private_or_restricted_ip(host_str: str) -> bool:
    cleaned = host_str.strip().strip("[]").split("%", 1)[0]
    try:
        ip = ipaddress.ip_address(cleaned)
        if ip.version == 4:
            if any(ip in net for net in PRIVATE_IPV4_NETWORKS):
                return True
            if (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_reserved
                or ip.is_multicast
                or ip.is_unspecified
            ):
                return True
        elif ip.version == 6:
            if ip.ipv4_mapped:
                return is_private_or_restricted_ip(str(ip.ipv4_mapped))
            if any(ip in net for net in PRIVATE_IPV6_NETWORKS):
                return True
            if (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_reserved
                or ip.is_multicast
                or ip.is_unspecified
            ):
                return True
        return False
    except ValueError:
        return False


def validate_and_sanitize_url(raw_url: str, *, allow_loopback: bool = False) -> str:
    if not raw_url or not isinstance(raw_url, str):
        raise HTTPException(status_code=400, detail="URL must be a non-empty string.")

    trimmed = raw_url.strip()
    if len(trimmed) > 2048:
        raise HTTPException(status_code=400, detail="URL exceeds maximum length of 2048 characters.")

    parsed = urlparse(trimmed)
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported URL scheme '{parsed.scheme}'; only http and https are allowed.",
        )

    if parsed.username or parsed.password:
        raise HTTPException(status_code=400, detail="URLs with embedded credentials are blocked.")

    hostname = (parsed.hostname or "").lower().rstrip(".")
    if not hostname:
        raise HTTPException(status_code=400, detail="URL hostname is missing.")

    is_loopback_host = hostname in ("127.0.0.1", "localhost", "::1")
    if allow_loopback and is_loopback_host:
        return parsed.geturl()

    if hostname in BLOCKED_HOSTNAMES or any(hostname.endswith(suffix) for suffix in BLOCKED_SUFFIXES):
        raise HTTPException(status_code=400, detail="Blocked internal or restricted hostname.")

    if is_private_or_restricted_ip(hostname):
        raise HTTPException(
            status_code=400,
            detail="Blocked private or loopback IP address (SSRF protection).",
        )

    return parsed.geturl()


def validate_html_payload(html: str) -> int:
    if not isinstance(html, str):
        raise HTTPException(status_code=400, detail="HTML payload must be a string.")
    max_bytes = get_max_html_bytes()
    size_bytes = len(html.encode("utf-8", errors="replace"))
    if size_bytes > max_bytes:
        raise HTTPException(
            status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
            detail=f"HTML payload ({size_bytes} bytes) exceeds limit of {max_bytes} bytes.",
        )
    return size_bytes


def verify_internal_token(token: str | None = Security(API_KEY_HEADER)) -> str:
    expected = (os.getenv("PYTHON_SERVICE_TOKEN") or "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Internal service authentication is not configured (fail-closed).",
        )
    provided = (token or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service token (X-OriginZero-Python-Token).",
        )
    return provided

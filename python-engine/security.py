import hmac
import ipaddress
import os
from urllib.parse import urlparse
from fastapi import HTTPException, Security, status
from fastapi.security import APIKeyHeader

API_KEY_HEADER = APIKeyHeader(name="X-OriginZero-Python-Token", auto_error=False)
DEFAULT_MAX_HTML_BYTES = 2 * 1024 * 1024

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
    ipaddress.ip_network("2001:0000::/32"),
    ipaddress.ip_network("2001:db8::/32"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("ff00::/8"),
]

BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata.google.internal",
    "metadata.goog",
    "metadata",
    "internal",
    "instance-data",
}


def allow_loopback_metadata_urls() -> bool:
    is_prod = (
        os.getenv("NODE_ENV", "").lower() == "production"
        or os.getenv("ENV", "").lower() == "production"
    )
    if is_prod:
        return False
    return os.getenv("PYTHON_ALLOW_LOOPBACK", "").lower() == "true"


def get_max_html_bytes() -> int:
    raw = os.getenv("PYTHON_MAX_HTML_BYTES", "").strip()
    if raw:
        try:
            parsed = int(raw)
            if parsed > 0:
                return parsed
        except ValueError:
            pass
    return DEFAULT_MAX_HTML_BYTES


def validate_html_payload(html: str) -> None:
    max_bytes = get_max_html_bytes()
    size = len(html.encode("utf-8", errors="ignore"))
    if size > max_bytes:
        raise HTTPException(
            status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
            detail=f"HTML payload exceeds maximum allowed size ({max_bytes} bytes).",
        )


def is_private_or_restricted_ip(host_str: str, allow_loopback: bool = False) -> bool:
    cleaned = host_str.strip("[]").split("%")[0]
    try:
        ip = ipaddress.ip_address(cleaned)
        if ip.version == 4:
            if allow_loopback and ip.is_loopback:
                return False
            if any(ip in net for net in PRIVATE_IPV4_NETWORKS):
                return True
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return True
        elif ip.version == 6:
            if allow_loopback and ip.is_loopback:
                return False
            if ip.ipv4_mapped:
                mapped = ip.ipv4_mapped
                if allow_loopback and mapped.is_loopback:
                    return False
                return any(mapped in net for net in PRIVATE_IPV4_NETWORKS)
            # Check 6to4 (2002::/16) embedded IPv4
            if ip in ipaddress.ip_network("2002::/16"):
                embedded_v4_int = (int(ip) >> 80) & 0xFFFFFFFF
                embedded_v4 = ipaddress.IPv4Address(embedded_v4_int)
                if any(embedded_v4 in net for net in PRIVATE_IPV4_NETWORKS):
                    return True
            if any(ip in net for net in PRIVATE_IPV6_NETWORKS):
                return True
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return True
        return False
    except ValueError:
        return False


def validate_and_sanitize_url(raw_url: str, allow_loopback: bool = False) -> str:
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

    hostname = (parsed.hostname or "").strip("[]").lower()
    if not hostname:
        raise HTTPException(status_code=400, detail="URL hostname is missing.")

    is_loopback_host = hostname in ("localhost", "127.0.0.1", "::1") or hostname.endswith(".localhost")
    if not (allow_loopback and is_loopback_host):
        if (
            hostname in BLOCKED_HOSTNAMES
            or hostname.endswith(".localhost")
            or hostname.endswith(".internal")
            or hostname.endswith(".local")
            or hostname.endswith(".arpa")
        ):
            raise HTTPException(status_code=400, detail="Blocked internal or restricted hostname.")

    if is_private_or_restricted_ip(hostname, allow_loopback=allow_loopback):
        raise HTTPException(
            status_code=400,
            detail="Blocked private or loopback IP address (SSRF protection).",
        )

    return parsed.geturl()


def verify_internal_token(token: str | None = Security(API_KEY_HEADER)) -> str:
    expected = os.getenv("PYTHON_SERVICE_TOKEN") or os.getenv("ORIGINZERO_PYTHON_TOKEN")
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PYTHON_SERVICE_TOKEN is required.",
        )
    if not token or not hmac.compare_digest(token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service token (X-OriginZero-Python-Token).",
        )
    return token

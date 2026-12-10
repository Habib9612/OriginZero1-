import hmac
import ipaddress
import os
import socket
from urllib.parse import urlparse
from fastapi import HTTPException, Security, status
from fastapi.security import APIKeyHeader

API_KEY_HEADER = APIKeyHeader(name="X-OriginZero-Python-Token", auto_error=False)

PRIVATE_IPV4_NETWORKS = [
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("172.16.0.0/12"),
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
    ipaddress.ip_network("2001:db8::/32"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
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

def is_private_or_restricted_ip(host_str: str) -> bool:
    cleaned = host_str.strip("[]").split("%")[0]
    try:
        ip = ipaddress.ip_address(cleaned)
        if ip.version == 4:
            if any(ip in net for net in PRIVATE_IPV4_NETWORKS):
                return True
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return True
        elif ip.version == 6:
            if ip.ipv4_mapped:
                mapped = ip.ipv4_mapped
                return any(mapped in net for net in PRIVATE_IPV4_NETWORKS)
            if any(ip in net for net in PRIVATE_IPV6_NETWORKS):
                return True
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return True
        return False
    except ValueError:
        return False

def validate_and_sanitize_url(raw_url: str, resolve_dns: bool = True) -> str:
    if not raw_url or not isinstance(raw_url, str):
        raise HTTPException(status_code=400, detail="URL must be a non-empty string.")
    
    trimmed = raw_url.strip()
    if len(trimmed) > 2048:
        raise HTTPException(status_code=400, detail="URL exceeds maximum length of 2048 characters.")

    parsed = urlparse(trimmed)
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail=f"Unsupported URL scheme '{parsed.scheme}'; only http and https are allowed.")

    if parsed.username or parsed.password:
        raise HTTPException(status_code=400, detail="URLs with embedded credentials are blocked.")

    hostname = (parsed.hostname or "").strip("[]").lower()
    if not hostname:
        raise HTTPException(status_code=400, detail="URL hostname is missing.")

    if (
        hostname in BLOCKED_HOSTNAMES
        or hostname.endswith(".localhost")
        or hostname.endswith(".internal")
        or hostname.endswith(".local")
        or hostname.endswith(".arpa")
    ):
        raise HTTPException(status_code=400, detail="Blocked internal or restricted hostname.")

    if is_private_or_restricted_ip(hostname):
        raise HTTPException(status_code=400, detail="Blocked private or loopback IP address (SSRF protection).")

    if resolve_dns:
        try:
            addr_infos = socket.getaddrinfo(hostname, None, proto=socket.IPPROTO_TCP)
        except OSError:
            raise HTTPException(status_code=400, detail=f"Could not resolve target hostname '{hostname}'.")
        if not addr_infos:
            raise HTTPException(status_code=400, detail=f"No addresses resolved for hostname '{hostname}'.")
        for info in addr_infos:
            resolved_ip = info[4][0]
            if is_private_or_restricted_ip(resolved_ip):
                raise HTTPException(status_code=400, detail="Target hostname resolves to a restricted network range (SSRF protection).")

    return parsed.geturl()

def verify_internal_token(token: str | None = Security(API_KEY_HEADER)) -> str:
    expected = os.getenv("PYTHON_SERVICE_TOKEN")
    is_prod = os.getenv("NODE_ENV", "").lower() == "production" or os.getenv("ENV", "").lower() == "production"
    if not expected:
        if is_prod:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="PYTHON_SERVICE_TOKEN is required in production mode."
            )
        return "dev-unsecured"
    if not token or not hmac.compare_digest(token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service token (X-OriginZero-Python-Token)."
        )
    return token

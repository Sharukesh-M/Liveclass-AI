from __future__ import annotations

import ipaddress
import socket
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from app.utils.logger import get_logger

logger = get_logger("wireless_mic.tls")


def detect_lan_ipv4() -> str:
    """
    Detects the primary active local network (Wi-Fi / Ethernet) IPv4 address.
    Falls back cleanly to non-loopback interface lookup or 127.0.0.1 when offline.
    """
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.settimeout(0.3)
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except Exception:
        pass

    try:
        hostname = socket.gethostname()
        for addr in socket.gethostbyname_ex(hostname)[2]:
            if addr and not addr.startswith("127."):
                return addr
    except Exception:
        pass

    return "127.0.0.1"


def ensure_lan_tls_cert(security_dir: Path, lan_ip: str | None = None) -> tuple[Path, Path]:
    """
    Generates (or refreshes if SAN/expiry changed) a local ECDSA P-256 TLS certificate
    for the LAN Wireless-Mic HTTPS/WSS Gateway so Android Chrome can grant getUserMedia().
    """
    security_dir.mkdir(parents=True, exist_ok=True)
    cert_path = security_dir / "lan_cert.pem"
    key_path = security_dir / "lan_key.pem"
    meta_path = security_dir / "lan_cert_ip.txt"

    active_ip = lan_ip or detect_lan_ipv4()
    if cert_path.exists() and key_path.exists() and meta_path.exists():
        try:
            prev_ip = meta_path.read_text(encoding="utf-8").strip()
            existing = x509.load_pem_x509_certificate(cert_path.read_bytes())
            if prev_ip == active_ip and existing.not_valid_after_utc > datetime.now(timezone.utc) + timedelta(days=2):
                return cert_path, key_path
        except Exception:
            pass

    key = ec.generate_private_key(ec.SECP256R1())
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "LIVECLASS AI Local Classroom"),
            x509.NameAttribute(NameOID.COMMON_NAME, active_ip),
        ]
    )

    san_entries: list[x509.GeneralName] = [
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.IPv4Address("127.0.0.1")),
    ]
    try:
        ip_obj = ipaddress.ip_address(active_ip)
        if active_ip != "127.0.0.1":
            san_entries.append(x509.IPAddress(ip_obj))
    except ValueError:
        pass

    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=90))
        .add_extension(x509.SubjectAlternativeName(san_entries), critical=False)
        .sign(key, hashes.SHA256())
    )

    key_bytes = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.TraditionalOpenSSL,
        encryption_algorithm=serialization.NoEncryption(),
    )
    cert_bytes = cert.public_bytes(serialization.Encoding.PEM)

    key_path.write_bytes(key_bytes)
    cert_path.write_bytes(cert_bytes)
    meta_path.write_text(active_ip, encoding="utf-8")
    logger.info("Generated LAN TLS certificate for %s at %s", active_ip, cert_path)
    return cert_path, key_path

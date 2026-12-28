"""Password hashing and PIN crypto helpers for MEEKA's ERP.

Extracted from backend/main.py with identical behavior so callers can be
migrated incrementally and unit-tested without importing the full FastAPI app.
"""

import base64
import hashlib
import hmac
import secrets


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120000)
    return f"pbkdf2_sha256$120000${salt}${digest.hex()}"


def verify_password(password: str, password_hash: str) -> bool:
    try:
        algorithm, rounds, salt, expected = password_hash.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), int(rounds))
        return hmac.compare_digest(digest.hex(), expected)
    except (ValueError, TypeError):
        return False


def pin_lookup(pin: str, secret: str) -> str:
    """A deterministic lookup allows unique PIN generation without storing PINs."""
    return hmac.new(secret.encode("utf-8"), pin.encode("utf-8"), hashlib.sha256).hexdigest()


def encrypt_pin(pin: str, secret: str) -> str:
    """Encrypt a PIN for admin reveal without storing it in plaintext."""
    nonce = secrets.token_bytes(16)
    data = pin.encode("utf-8")
    stream = b""
    counter = 0
    while len(stream) < len(data):
        stream += hashlib.sha256(secret.encode("utf-8") + nonce + counter.to_bytes(4, "big")).digest()
        counter += 1
    ciphertext = bytes(value ^ stream[index] for index, value in enumerate(data))
    tag = hmac.new(secret.encode("utf-8"), nonce + ciphertext, hashlib.sha256).digest()[:16]
    return base64.urlsafe_b64encode(nonce + ciphertext + tag).decode("ascii")


def decrypt_pin(value: str, secret: str) -> str | None:
    try:
        raw = base64.urlsafe_b64decode(value.encode("ascii"))
        nonce, ciphertext, tag = raw[:16], raw[16:-16], raw[-16:]
        expected = hmac.new(secret.encode("utf-8"), nonce + ciphertext, hashlib.sha256).digest()[:16]
        if not hmac.compare_digest(tag, expected):
            return None
        stream = b""
        counter = 0
        while len(stream) < len(ciphertext):
            stream += hashlib.sha256(secret.encode("utf-8") + nonce + counter.to_bytes(4, "big")).digest()
            counter += 1
        return bytes(value ^ stream[index] for index, value in enumerate(ciphertext)).decode("utf-8")
    except (ValueError, TypeError, UnicodeDecodeError):
        return None

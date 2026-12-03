"""Encryption of stored credentials with the configured Fernet key."""

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings


def get_fernet() -> Fernet:
    key = get_settings().credential_encryption_key
    if not key:
        raise RuntimeError("CREDENTIAL_ENCRYPTION_KEY must be configured before storing provider credentials")
    try:
        return Fernet(key.encode())
    except (ValueError, TypeError) as error:
        raise RuntimeError("CREDENTIAL_ENCRYPTION_KEY must be a valid Fernet key") from error


def encrypt_credential(value: str) -> str:
    return get_fernet().encrypt(value.encode()).decode()


def decrypt_credential(value: str) -> str:
    try:
        return get_fernet().decrypt(value.encode()).decode()
    except (InvalidToken, ValueError, TypeError) as error:
        raise RuntimeError("Stored credentials cannot be decrypted") from error

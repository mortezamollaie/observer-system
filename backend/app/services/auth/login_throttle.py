"""In-memory tracking of failed sign-ins used to lock out repeated guesses per client and email."""

import time
from threading import Lock

# In-memory login throttling. Good enough for the single-process API container
# this project ships with; a multi-instance deployment would need a shared store.
_MAX_FAILED_ATTEMPTS = 5


_LOCKOUT_WINDOW_SECONDS = 900


_MAX_TRACKED_KEYS = 10000


_failed_attempts: dict[str, list[float]] = {}


_failed_attempts_lock = Lock()


def _recent_failures(key: str) -> list[float]:
    cutoff = time.time() - _LOCKOUT_WINDOW_SECONDS
    return [attempt for attempt in _failed_attempts.get(key, []) if attempt >= cutoff]


def is_locked_out(key: str) -> bool:
    with _failed_attempts_lock:
        attempts = _recent_failures(key)
        if attempts:
            _failed_attempts[key] = attempts
        else:
            _failed_attempts.pop(key, None)
        return len(attempts) >= _MAX_FAILED_ATTEMPTS


def register_failed_attempt(key: str) -> None:
    with _failed_attempts_lock:
        attempts = _recent_failures(key)
        if key not in _failed_attempts and len(_failed_attempts) >= _MAX_TRACKED_KEYS:
            cutoff = time.time() - _LOCKOUT_WINDOW_SECONDS
            expired_keys = [
                candidate
                for candidate, failures in _failed_attempts.items()
                if not any(attempt >= cutoff for attempt in failures)
            ]
            for candidate in expired_keys:
                _failed_attempts.pop(candidate, None)
            if len(_failed_attempts) >= _MAX_TRACKED_KEYS:
                _failed_attempts.pop(next(iter(_failed_attempts)), None)
        attempts.append(time.time())
        _failed_attempts[key] = attempts


def clear_failed_attempts(key: str) -> None:
    with _failed_attempts_lock:
        _failed_attempts.pop(key, None)

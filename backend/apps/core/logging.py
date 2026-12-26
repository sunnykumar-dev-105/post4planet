import logging
import re

_PATTERNS = [
    (re.compile(r"(password|token|secret|authorization)([\"']?\s*[:=]\s*[\"']?)[^\s\"',}]+", re.I), r"\1\2[redacted]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"), "[email]"),
]


class RedactFilter(logging.Filter):
    """Removes credentials and e-mail addresses from log lines."""

    def filter(self, record):
        msg = record.getMessage()
        for pattern, repl in _PATTERNS:
            msg = pattern.sub(repl, msg)
        record.msg, record.args = msg, ()
        return True

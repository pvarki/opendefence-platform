"""mumblermapi entrypoint"""

from __future__ import annotations

import logging
import os

import uvicorn
from libpvarki.logging import init_logging

from .api import create_app


def main() -> None:
    """Serve the integration API"""
    init_logging(logging.INFO)
    port = int(os.environ.get("MUMBLERMAPI_PORT", "8000"))
    # The pod network is the only interface; Linkerd and the API's own identity checks guard it.
    uvicorn.run(create_app(), host="0.0.0.0", port=port, log_config=None)  # nosec B104

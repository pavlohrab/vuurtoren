"""The language server of the computer app writes a log that a report may carry: stderr only
(``desktop/src-tauri/src/sidecar.rs`` throws stdout away). No word a person looked up is in it."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx

WORD = "kippenhok"
SENTENCE = "Ik woon in een huis"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_a_request_with_a_word_leaves_nothing_on_stderr(tmp_path: Path) -> None:
    port = _free_port()
    env = os.environ | {
        "VUURTOREN_PORT": str(port),
        "VUURTOREN_DATA_DIR": str(tmp_path),
        "VUURTOREN_PACKS": "off",
        "VUURTOREN_WARMUP": "0",
        "PYTHONUNBUFFERED": "1",
    }
    env.pop("VUURTOREN_NLP_TOKEN", None)
    out, err = tmp_path / "stdout", tmp_path / "stderr"
    with out.open("w") as stdout, err.open("w") as stderr:
        # The app's own start, so its logging is the one that runs.
        server = subprocess.Popen(
            [sys.executable, "-c", "from vuurtoren_nlp.sidecar import main; main()"],
            env=env,
            stdin=subprocess.PIPE,
            stdout=stdout,
            stderr=stderr,
        )
        try:
            url = f"http://127.0.0.1:{port}"
            deadline = time.monotonic() + 90
            while True:
                try:
                    httpx.get(f"{url}/health", timeout=5)
                    break
                except httpx.TransportError:
                    assert server.poll() is None, err.read_text()
                    assert time.monotonic() < deadline, err.read_text()
                    time.sleep(0.2)
            # A word in an address, as the line with the request then holds it.
            httpx.get(f"{url}/health", params={"word": WORD}, timeout=60)
            httpx.post(f"{url}/entry", json={"lang": "nl", "word": WORD}, timeout=60)
            httpx.post(
                f"{url}/analyze/text", json={"lang": "nl", "texts": [f"{SENTENCE}."]}, timeout=60
            )
            httpx.post(f"{url}/translate", json={"texts": [f"{SENTENCE}."]}, timeout=60)
        finally:
            server.terminate()
            server.wait(timeout=30)

    # The request was logged, on the stream that the app throws away.
    assert WORD in out.read_text()
    log = err.read_text()
    assert "Uvicorn running" in log
    assert WORD not in log
    assert SENTENCE not in log

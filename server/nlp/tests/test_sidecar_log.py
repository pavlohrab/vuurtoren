"""The language server of the computer app writes a log that a report may carry: stderr only
(``desktop/src-tauri/src/sidecar.rs`` throws stdout away). No word a person looked up is in it."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import httpx

WORD = "kippenhok"
SENTENCE = "Ik woon in een huis"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@contextmanager
def _sidecar(tmp_path: Path, code: str = "") -> Iterator[str]:
    """The app's own start, after `code`; its two streams go to files in `tmp_path`."""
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
            [sys.executable, "-c", f"{code}\nfrom vuurtoren_nlp.sidecar import main; main()"],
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
            yield url
        finally:
            server.terminate()
            server.wait(timeout=30)


def test_a_request_with_a_word_leaves_nothing_on_stderr(tmp_path: Path) -> None:
    with _sidecar(tmp_path) as url:
        # A word in an address, as the line with the request then holds it.
        httpx.get(f"{url}/health", params={"word": WORD}, timeout=60)
        httpx.post(f"{url}/entry", json={"lang": "nl", "word": WORD}, timeout=60)
        httpx.post(
            f"{url}/analyze/text", json={"lang": "nl", "texts": [f"{SENTENCE}."]}, timeout=60
        )
        httpx.post(f"{url}/translate", json={"texts": [f"{SENTENCE}."]}, timeout=60)

    # The request was logged, on the stream that the app throws away.
    assert WORD in (tmp_path / "stdout").read_text()
    log = (tmp_path / "stderr").read_text()
    assert "Uvicorn running" in log
    assert WORD not in log
    assert SENTENCE not in log


# A fault of the server's own, logged by uvicorn and by the app's own `log.exception`.
FAULTS = f"""
import logging
from vuurtoren_nlp.app import app

@app.get("/fault")
def fault():
    try:
        {{}}["{WORD}"]
    except KeyError as e:
        logging.getLogger("vuurtoren_nlp").exception("a fault was caught")
        raise ValueError("no entry for {SENTENCE}") from e
"""


def test_a_fault_leaves_its_kind_and_place_but_nothing_it_quotes(tmp_path: Path) -> None:
    with _sidecar(tmp_path, FAULTS) as url:
        assert httpx.get(f"{url}/fault", timeout=60).status_code == 500
    log = (tmp_path / "stderr").read_text()
    assert "a fault was caught" in log
    assert "Exception in ASGI application" in log
    assert "KeyError" in log and "ValueError" in log
    assert ", in fault" in log
    # The source line that raised is code, but this one is written with the word in it.
    assert WORD not in log
    assert SENTENCE not in log

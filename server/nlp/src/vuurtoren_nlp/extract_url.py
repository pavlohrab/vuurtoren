"""Fetch a web page safely (SSRF-protected) and extract its main text with trafilatura.

Safety model: only http/https; the hostname is resolved by us, every resolved address must be
publicly routable (no private/loopback/link-local/multicast/reserved, IPv4 or IPv6), and the
request is then sent to that *validated IP* (Host header + TLS SNI keep the original name) so a
DNS answer cannot change between check and connect. Redirects are followed manually, each hop
going through the same checks (max 5 hops, 10 s per read, 20 s in total, 5 MB body). The total
deadline stops a server that drips bytes just fast enough to beat the per-read timeout.
"""

from __future__ import annotations

import ipaddress
import logging
import re
import socket
import time
import xml.etree.ElementTree as ET
from collections.abc import Callable
from urllib.parse import urljoin, urlsplit

import httpx

from vuurtoren_nlp.cleanup import normalize_text
from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.offsets import utf16

MAX_REDIRECTS = 5
TIMEOUT_SECONDS = 10.0
TOTAL_DEADLINE_SECONDS = 20.0
MAX_BYTES = 5 * 1024 * 1024
MIN_TEXT_CHARS = 40
_REDIRECT_CODES = {301, 302, 303, 307, 308}
_TEXT_TYPES = ("text/html", "application/xhtml+xml", "text/plain", "application/xml", "text/xml")

log = logging.getLogger(__name__)

IP = ipaddress.IPv4Address | ipaddress.IPv6Address


def is_public_ip(ip: IP) -> bool:
    """True only for globally routable unicast addresses (IPv4-mapped IPv6 is unwrapped)."""
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if isinstance(ip, ipaddress.IPv6Address) and ip.sixtofour is not None:
        return is_public_ip(ip.sixtofour)
    return ip.is_global and not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def resolve_host(host: str, port: int) -> list[IP]:
    """Resolve ``host`` to IP addresses (a seam that tests replace; never used for IP literals)."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as e:
        raise ServiceError(422, f"Could not find the site '{host}'. Check the web address.") from e
    return list(dict.fromkeys(ipaddress.ip_address(i[4][0].split("%")[0]) for i in infos))


def validate_url(url: str) -> tuple[str, int, IP]:
    """Check scheme/host/credentials and return ``(host, port, validated_ip)`` for the URL.

    Raises:
        ServiceError: 400 for non-http(s) URLs or any host resolving to a non-public address;
            422 if the host does not resolve.
    """
    try:
        parts = urlsplit(url.strip())
        port = parts.port
    except ValueError as e:
        raise ServiceError(400, "Invalid URL.") from e
    if parts.scheme not in {"http", "https"}:
        raise ServiceError(400, "Only http and https URLs are supported.")
    host = parts.hostname
    if not host:
        raise ServiceError(400, "URL has no host.")
    if parts.username or parts.password:
        raise ServiceError(400, "URLs with credentials are not allowed.")
    port = port or (443 if parts.scheme == "https" else 80)
    try:
        addrs = [ipaddress.ip_address(host)]  # IP literal
    except ValueError:
        addrs = resolve_host(host, port)
    if not addrs:
        raise ServiceError(422, f"Could not find the site '{host}'. Check the web address.")
    if not all(is_public_ip(a) for a in addrs):
        raise ServiceError(400, "URL points to a private or reserved address and is blocked.")
    return host, port, addrs[0]


def _make_transport() -> httpx.BaseTransport | None:
    """Transport factory (tests substitute a mock transport). ``None`` = default network."""
    return None


transport_factory: Callable[[], httpx.BaseTransport | None] = _make_transport
monotonic: Callable[[], float] = time.monotonic
"""Clock for the total deadline (tests substitute a fake)."""

_TOO_SLOW = "The page took too long to respond (20 s limit)."


def _check_deadline(deadline: float) -> None:
    if monotonic() > deadline:
        raise ServiceError(422, _TOO_SLOW)


def _request_pinned(
    client: httpx.Client, url: str, deadline: float = float("inf")
) -> tuple[httpx.Response, bytes]:
    """GET ``url`` against its validated IP; returns the response head and (capped) body."""
    host, port, ip = validate_url(url)
    parts = urlsplit(url)
    target = httpx.URL(url).copy_with(host=str(ip))
    headers = {
        "Host": host if parts.port is None else f"{host}:{port}",
        # An honest name with a way to reach us: Wikipedia refuses one that pretends to be a
        # browser ("Mozilla/5.0 (compatible; …)" got 403 on every system).
        "User-Agent": "VuurtorenReader/1.0 (+https://vuurtoren.app)",
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.5",
    }
    ext = {"sni_hostname": host} if parts.scheme == "https" else {}
    with client.stream("GET", target, headers=headers, extensions=ext) as resp:
        if resp.status_code in _REDIRECT_CODES:
            return resp, b""
        if resp.status_code >= 400:
            raise ServiceError(422, f"The page could not be fetched (HTTP {resp.status_code}).")
        ctype = resp.headers.get("content-type", "text/html").split(";")[0].strip().lower()
        if ctype and ctype not in _TEXT_TYPES:
            raise ServiceError(415, "This link is not a web page.")
        body = bytearray()
        for chunk in resp.iter_bytes():
            _check_deadline(deadline)
            body += chunk
            if len(body) > MAX_BYTES:
                raise ServiceError(413, "Page is too large (limit 5 MB).")
        return resp, bytes(body)


def fetch_html(url: str) -> tuple[bytes, str]:
    """Fetch ``url`` following redirects manually. Returns ``(body, final_url)``.

    Raises:
        ServiceError: 400 blocked/invalid, 413 too large, 415 wrong type, 422 unfetchable or
            slower than ``TOTAL_DEADLINE_SECONDS`` overall.
    """
    deadline = monotonic() + TOTAL_DEADLINE_SECONDS
    try:
        with httpx.Client(
            transport=transport_factory(),
            timeout=TIMEOUT_SECONDS,
            follow_redirects=False,
            trust_env=False,
        ) as client:
            current = url
            for _ in range(MAX_REDIRECTS + 1):
                _check_deadline(deadline)
                resp, body = _request_pinned(client, current, deadline)
                if resp.status_code not in _REDIRECT_CODES:
                    return body, current
                location = resp.headers.get("location")
                if not location:
                    raise ServiceError(
                        422, "The site sent a broken redirect, so the page could not be fetched."
                    )
                current = urljoin(current, location)
            raise ServiceError(422, f"Too many redirects (more than {MAX_REDIRECTS}).")
    except httpx.TimeoutException as e:
        raise ServiceError(422, "The page took too long to respond (10 s timeout).") from e
    except httpx.HTTPError as e:
        raise ServiceError(422, f"The page could not be fetched ({type(e).__name__}).") from e


_LEVELS = {"h1": 1, "h2": 2, "h3": 3}
_BLOCKS = {"p", "head", "list", "item", "quote", "code", "table", "row", "cell", "div"}
_INLINE_WHEN_NESTED = {"quote", "code"}
_QUOTE_CHARS = "\"'\u201c\u201d\u201e\u2018\u2019\u201a\u00ab\u00bb\u2039\u203a"
_BREAK = "\x00"
LEAD_INS = ("lees ook", "leestip", "lees meer", "volg ons", "luister ook")
_LEAD_IN = re.compile(rf"(?:{'|'.join(LEAD_INS)})(?!\w)")
CLUTTER_MAX_WORDS = 12


def _inline(el: ET.Element) -> tuple[str, str]:
    """``(all text, text outside <ref>)`` of an inline run; ``<lb/>`` becomes ``_BREAK``."""
    text, plain = [el.text or ""], [el.text or ""]
    for child in el:
        if child.tag == "lb":
            text.append(_BREAK)
            plain.append(_BREAK)
        else:
            t, p = _inline(child)
            text.append(t)
            plain.append("" if child.tag == "ref" else p)
        text.append(child.tail or "")
        plain.append(child.tail or "")
    return "".join(text), "".join(plain)


def _paragraphs(text: str, plain: str, linked: bool) -> list[tuple[int | None, str, bool]]:
    """Split an inline run at line breaks into ``(None, paragraph, is_link_only)`` blocks."""
    link_only = linked and not plain.replace(_BREAK, "").strip()
    out = []
    for line in text.split(_BREAK):
        line = normalize_text(" ".join(line.split()))
        if line:
            out.append((None, line, link_only))
    return out


def _walk(el: ET.Element, out: list[tuple[int | None, str, bool]]) -> None:
    """Flatten ``el``'s children into blocks: ``(level, text, is_link_only)``, level None = text."""
    for child in el:
        if child.tag == "head" and child.get("rend") in _LEVELS:
            text = normalize_text(" ".join(_inline(child)[0].replace(_BREAK, " ").split()))
            if text:
                out.append((_LEVELS[child.get("rend", "")], text, False))
        elif any(_is_block(c) for c in child):
            # mixed: inline text around nested blocks (a list in an item, paragraphs in a quote)
            run = ET.Element("run")
            run.text = child.text
            for c in child:
                if _is_block(c):
                    out.extend(_paragraphs(*_inline(run), linked=_has_ref(run)))
                    _walk(_wrap(c), out)
                    run = ET.Element("run")
                    run.text = c.tail
                else:
                    run.append(c)
            out.extend(_paragraphs(*_inline(run), linked=_has_ref(run)))
        else:
            out.extend(_paragraphs(*_inline(child), linked=_has_ref(child)))


def _is_block(el: ET.Element) -> bool:
    """A nested block; an inline ``<q>`` or ``<code>`` (no blocks inside) stays in its text."""
    if el.tag in _INLINE_WHEN_NESTED:
        return any(c.tag in _BLOCKS for c in el)
    return el.tag in _BLOCKS


def _has_ref(el: ET.Element) -> bool:
    return el.find(".//ref") is not None


def _wrap(el: ET.Element) -> ET.Element:
    """A parent holding only ``el`` (without its tail), so ``_walk`` handles it as a child."""
    copy = ET.Element(el.tag, el.attrib)
    copy.text = el.text
    copy.extend(list(el))
    box = ET.Element("box")
    box.append(copy)
    return box


def _bare(text: str) -> str:
    return text.strip().strip(_QUOTE_CHARS).strip().casefold()


def _is_clutter(text: str, link_only: bool) -> bool:
    if len(text.split()) > CLUTTER_MAX_WORDS:
        return False
    return link_only or _LEAD_IN.match(text.casefold()) is not None


def _has_text_under(blocks: list[tuple[int | None, str, bool]], i: int) -> bool:
    """True when a paragraph follows heading ``i`` before a heading of its level or higher."""
    level = blocks[i][0]
    assert level is not None
    for other, _, _ in blocks[i + 1 :]:
        if other is None:
            return True
        if other <= level:
            return False
    return False


ABBREVIATIONS = {"etc", "enz", "bijv", "ca", "nr", "e.d", "o.a"}


def _ends_in_full_stop(text: str) -> bool:
    return text.endswith(".") and not text.endswith("..")


def _is_sentence(text: str) -> bool:
    """Reads as a sentence: 4 or more words, ending in a lowercase word of 3 or more letters and
    a full stop. Numbers, Roman numerals, initials and abbreviations ("Stap 1.", "etc.") are not."""
    words = text.split()
    if len(words) < 4 or not _ends_in_full_stop(text):
        return False
    last = words[-1][:-1]
    return last.isalpha() and last.islower() and len(last) >= 3 and last not in ABBREVIATIONS


def parse_article(xml: str, title: str) -> tuple[str, list[dict]]:
    """Turn trafilatura's XML into ``(text, outline)``.

    Headings h1 to h3 become outline entries (an h1 equal to the title is dropped); list items,
    quotes and paragraphs become blank-line paragraphs. Short link-only and "Lees ook" style
    lines are dropped, then every heading with no paragraph before the next heading of its
    level or higher (a heading with subsections stays). A heading that reads as a sentence
    then becomes a paragraph, unless half or more of the page's headings end in a full stop
    (that site punctuates its headlines). ``char`` is in UTF-16.

    Raises:
        xml.etree.ElementTree.ParseError: when ``xml`` is not well-formed.
    """
    root = ET.fromstring(xml)
    main = root.find("main")
    blocks: list[tuple[int | None, str, bool]] = []
    _walk(main if main is not None else root, blocks)
    blocks = [
        b
        for b in blocks
        if not (b[0] is None and _is_clutter(b[1], b[2]))
        and not (b[0] == 1 and _bare(b[1]) == _bare(title))
    ]
    heads = [t for lvl, t, _ in blocks if lvl is not None]
    punctuated = 2 * sum(_ends_in_full_stop(t) for t in heads) >= len(heads)
    blocks = [b for i, b in enumerate(blocks) if b[0] is None or _has_text_under(blocks, i)]
    if not punctuated:
        blocks = [
            (None, t, k) if lvl is not None and _is_sentence(t) else (lvl, t, k)
            for lvl, t, k in blocks
        ]
    parts: list[str] = []
    outline: list[dict] = []
    pos = 0  # code points
    for level, text, _ in blocks:
        if parts:
            pos += 2
        if level is not None:
            outline.append({"level": level, "text": text, "char": pos})
        parts.append(text)
        pos += len(text)
    joined = "\n\n".join(parts)
    for o in outline:
        o["char"] = utf16(joined, o["char"])
    return joined, outline


TITLE_SEPARATORS = (" - ", " | ", " \u2013 ", " \u2014 ", " \u00b7 ", " :: ")
TITLE_TAIL_MAX_WORDS = 6


def _site_labels(url: str) -> set[str]:
    """Host labels without www and the top-level domain (nl.wikipedia.org: nl, wikipedia)."""
    labels = (urlsplit(url).hostname or "").lower().removeprefix("www.").split(".")
    return set(labels[:-1])


def title_from_heading(title: str, xml: str, url: str, sitename: str = "") -> str:
    """The page's first h1 when ``title`` is that h1, a separator and a short tail naming the site.

    The tail names the site when one of its words is a label of the URL host or it equals
    ``sitename``. Any other title stays ("Hoofdstuk 3 - De zee", "Ajax - Feyenoord").
    """
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return title
    first = next((h for h in root.iter("head") if h.get("rend") == "h1"), None)
    if first is None:
        return title
    heading = normalize_text(" ".join(_inline(first)[0].replace(_BREAK, " ").split()))
    flat = " ".join(title.split())
    site = " ".join(sitename.split()).casefold()
    labels = _site_labels(url)
    for sep in TITLE_SEPARATORS:
        head, found, tail = flat.partition(heading + sep)
        if not heading or not found or head or len(tail.split()) > TITLE_TAIL_MAX_WORDS:
            continue
        words = {w.strip(_QUOTE_CHARS + ".,:;!?()").casefold() for w in tail.split()}
        if words & labels or (site and tail.casefold() == site):
            return heading
    return title


def _plain_text(body: bytes, final_url: str) -> str:
    """The plain-text extraction used before outlines (the fallback for unparsable XML)."""
    import trafilatura

    text = trafilatura.extract(
        body,
        url=final_url,
        include_comments=False,
        include_tables=False,
        favor_precision=True,
    )
    # trafilatura already emits one paragraph per line: keep them as blank-line paragraphs
    paragraphs = [p.strip() for p in normalize_text(text or "").split("\n") if p.strip()]
    return "\n\n".join(paragraphs)


def extract_from_url(url: str) -> dict:
    """Fetch ``url`` and return ``{"title", "text", "url", "outline"}`` (``url`` = final URL).

    Raises:
        ServiceError: on blocked/unfetchable pages (4xx) or when no article text is found (422).
    """
    import trafilatura

    body, final_url = fetch_html(url)
    meta = trafilatura.extract_metadata(body, default_url=final_url)
    title = ((meta.title if meta and meta.title else "") or "").strip()
    xml = trafilatura.extract(
        body,
        url=final_url,
        output_format="xml",
        include_comments=False,
        include_tables=False,
        include_links=True,  # needed to see link-only lines; the links themselves are dropped
    )
    sitename = (meta.sitename if meta and meta.sitename else "") or ""
    outline: list[dict] | None
    try:
        title = title_from_heading(title, xml, final_url, sitename) if xml else title
        text, outline = parse_article(xml, title) if xml else ("", None)
    except Exception:  # malformed, nested too deep to walk, or a bug: never lose the import
        log.exception("Could not read the page's structure; using its plain text")
        text, outline = _plain_text(body, final_url), None
    if len(text) < MIN_TEXT_CHARS:
        raise ServiceError(422, "No readable article text found on that page.")
    return {"title": title, "text": text, "url": final_url, "outline": outline}

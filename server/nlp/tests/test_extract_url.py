"""URL extraction + SSRF protection. All network access is mocked (DNS and HTTP)."""

import ipaddress
import xml.etree.ElementTree as ET

import httpx
import pytest
from fastapi.testclient import TestClient

from vuurtoren_nlp import extract_url, offsets
from vuurtoren_nlp.app import app
from vuurtoren_nlp.extract_url import is_public_ip, parse_article, title_from_heading

client = TestClient(app)

ARTICLE = """<html><head><title>Een mooi artikel</title></head><body>
<nav>menu menu menu</nav>
<article><h1>Een mooi artikel</h1>
<p>Dit is de eerste alinea van het artikel. Ze bevat genoeg tekst om als inhoud te gelden.</p>
<p>De tweede alinea gaat verder over fietsen en huizen in Nederland, een land met veel water.</p>
</article><footer>footer links</footer></body></html>"""

PUBLIC_IP = "93.184.216.34"


class Net:
    """Mock network: DNS table + per-URL httpx handlers; records requests."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, dns: dict[str, str], handler) -> None:
        self.requests: list[httpx.Request] = []

        def resolve(host: str, port: int):
            if host not in dns:
                from vuurtoren_nlp.errors import ServiceError

                raise ServiceError(422, f"Could not resolve host '{host}'.")
            return [ipaddress.ip_address(dns[host])]

        def wrapped(request: httpx.Request) -> httpx.Response:
            self.requests.append(request)
            return handler(request)

        monkeypatch.setattr(extract_url, "resolve_host", resolve)
        monkeypatch.setattr(extract_url, "transport_factory", lambda: httpx.MockTransport(wrapped))


def html_ok(_: httpx.Request) -> httpx.Response:
    return httpx.Response(200, text=ARTICLE, headers={"content-type": "text/html; charset=utf-8"})


def post(url: str):
    return client.post("/extract/url", json={"url": url})


@pytest.mark.parametrize(
    ("ip", "public"),
    [
        ("93.184.216.34", True),
        ("8.8.8.8", True),
        ("2606:4700:4700::1111", True),
        ("127.0.0.1", False),
        ("10.0.0.5", False),
        ("172.16.3.4", False),
        ("192.168.1.1", False),
        ("169.254.169.254", False),
        ("100.64.0.1", False),
        ("0.0.0.0", False),
        ("224.0.0.1", False),
        ("240.0.0.1", False),
        ("::1", False),
        ("fe80::1", False),
        ("fc00::1", False),
        ("ff02::1", False),
        ("::ffff:127.0.0.1", False),
        ("::ffff:10.0.0.1", False),
        ("2002:7f00:0001::", False),  # 6to4 wrapping 127.0.0.1
    ],
)
def test_is_public_ip(ip: str, public: bool) -> None:
    assert is_public_ip(ipaddress.ip_address(ip)) is public


def test_extracts_title_and_text(monkeypatch: pytest.MonkeyPatch) -> None:
    net = Net(monkeypatch, {"example.nl": PUBLIC_IP}, html_ok)
    r = post("https://example.nl/artikel")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["title"] == "Een mooi artikel"
    assert "eerste alinea" in body["text"]
    assert "menu menu" not in body["text"]
    assert body["url"] == "https://example.nl/artikel"
    # connected to the validated IP, original name kept in Host header
    assert net.requests[0].url.host == PUBLIC_IP
    assert net.requests[0].headers["host"] == "example.nl"


@pytest.mark.parametrize(
    "url",
    [
        "ftp://example.nl/x",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "http://",
        "http://user:pw@example.nl/",
        "http://127.0.0.1/",
        "http://localhost/",
        "http://[::1]/",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.1.2.3:8000/",
        "http://[::ffff:192.168.0.1]/",
    ],
)
def test_blocked_urls_are_4xx(monkeypatch: pytest.MonkeyPatch, url: str) -> None:
    net = Net(monkeypatch, {"localhost": "127.0.0.1"}, html_ok)
    r = post(url)
    assert 400 <= r.status_code < 500
    assert "detail" in r.json()
    assert net.requests == []  # nothing was ever fetched


def test_hostname_resolving_to_private_ip_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    net = Net(monkeypatch, {"evil.example": "192.168.1.10"}, html_ok)
    r = post("https://evil.example/")
    assert r.status_code == 400
    assert "private" in r.json()["detail"]
    assert net.requests == []


def test_redirect_followed_and_rechecked(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.headers["host"] == "a.example":
            return httpx.Response(302, headers={"location": "https://b.example/final"})
        return html_ok(req)

    Net(monkeypatch, {"a.example": PUBLIC_IP, "b.example": "93.184.216.35"}, handler)
    r = post("https://a.example/start")
    assert r.status_code == 200
    assert r.json()["url"] == "https://b.example/final"


def test_redirect_to_internal_address_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "http://169.254.169.254/secret"})

    net = Net(monkeypatch, {"a.example": PUBLIC_IP}, handler)
    r = post("https://a.example/")
    assert r.status_code == 400
    assert len(net.requests) == 1  # the internal hop was never requested


def test_redirect_to_rebinding_host_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "http://internal.example/"})

    Net(monkeypatch, {"a.example": PUBLIC_IP, "internal.example": "10.0.0.7"}, handler)
    assert post("https://a.example/").status_code == 400


def test_too_many_redirects(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "/again"})

    net = Net(monkeypatch, {"loop.example": PUBLIC_IP}, handler)
    r = post("https://loop.example/")
    assert r.status_code == 422
    assert "redirect" in r.json()["detail"].lower()
    assert len(net.requests) == extract_url.MAX_REDIRECTS + 1


def test_http_error_status_is_422(monkeypatch: pytest.MonkeyPatch) -> None:
    Net(monkeypatch, {"x.example": PUBLIC_IP}, lambda _: httpx.Response(404, text="nope"))
    r = post("https://x.example/missing")
    assert r.status_code == 422
    assert "404" in r.json()["detail"]


def test_timeout_is_422(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(req: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=req)

    Net(monkeypatch, {"x.example": PUBLIC_IP}, handler)
    r = post("https://x.example/")
    assert r.status_code == 422
    assert "timeout" in r.json()["detail"]


def test_unresolvable_host_is_422(monkeypatch: pytest.MonkeyPatch) -> None:
    Net(monkeypatch, {}, html_ok)
    assert post("https://nxdomain.example/").status_code == 422


def test_non_html_content_type_415(monkeypatch: pytest.MonkeyPatch) -> None:
    Net(
        monkeypatch,
        {"x.example": PUBLIC_IP},
        lambda _: httpx.Response(200, content=b"\x00\x01", headers={"content-type": "image/png"}),
    )
    assert post("https://x.example/a.png").status_code == 415


def test_oversized_body_413(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(extract_url, "MAX_BYTES", 1000)
    Net(
        monkeypatch,
        {"x.example": PUBLIC_IP},
        lambda _: httpx.Response(
            200, content=b"<p>x</p>" * 500, headers={"content-type": "text/html"}
        ),
    )
    assert post("https://x.example/").status_code == 413


def test_page_without_article_text_422(monkeypatch: pytest.MonkeyPatch) -> None:
    Net(
        monkeypatch,
        {"x.example": PUBLIC_IP},
        lambda _: httpx.Response(
            200, text="<html><body><p>hi</p></body></html>", headers={"content-type": "text/html"}
        ),
    )
    r = post("https://x.example/")
    assert r.status_code == 422
    assert "No readable" in r.json()["detail"]


def test_slow_drip_hits_the_total_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each chunk arrives in time for the per-read timeout, but the whole body takes too long."""
    now = [0.0]

    def clock() -> float:
        now[0] += 3.0  # every check sees 3 s more
        return now[0]

    monkeypatch.setattr(extract_url, "monotonic", clock)
    Net(
        monkeypatch,
        {"x.example": PUBLIC_IP},
        lambda _: httpx.Response(
            200,
            content=iter([b"<p>drip</p>"] * 50),
            headers={"content-type": "text/html"},
        ),
    )
    r = post("https://x.example/")
    assert r.status_code == 422
    assert "too long" in r.json()["detail"]


LONG = "met genoeg woorden om als een echte alinea van het artikel te gelden"


def p(words: str) -> str:
    return f"<p>{words} {LONG}.</p>"


def doc(body: str) -> str:
    return f'<doc fingerprint="x"><main>{body}</main><comments/></doc>'


def at(text: str, char: int) -> str:
    """The text from UTF-16 offset ``char`` on."""
    return text.encode("utf-16-le")[2 * char :].decode("utf-16-le")


def test_outline_keeps_h1_to_h3_and_drops_the_title_h1() -> None:
    xml = doc(
        '<head rend="h1">Het nieuws</head>'
        + p("Eerste alinea")
        + '<head rend="h2">Het weer</head>'
        + p("Over het weer")
        + '<head rend="h3">Morgen</head>'
        + p("Over morgen")
        + '<head rend="h4">Klein</head>'
        + p("Onder de kleine kop")
    )
    text, outline = parse_article(xml, "Het nieuws")
    assert [(o["level"], o["text"]) for o in outline] == [(2, "Het weer"), (3, "Morgen")]
    assert "Klein" in text
    assert not text.startswith("Het nieuws")
    for o in outline:
        assert at(text, o["char"]).startswith(o["text"])


def test_title_h1_match_ignores_case_and_quotes() -> None:
    xml = doc('<head rend="h1">“Het Nieuws”</head>' + p("Eerste alinea"))
    text, outline = parse_article(xml, "'het nieuws'")
    assert outline == []
    assert "Nieuws" not in text


def test_an_h1_that_is_not_the_title_stays() -> None:
    xml = doc('<head rend="h1">Iets anders</head>' + p("Eerste alinea"))
    text, outline = parse_article(xml, "Het nieuws")
    assert outline == [{"level": 1, "text": "Iets anders", "char": 0}]
    assert text.startswith("Iets anders\n\nEerste alinea")


def test_outline_offsets_after_an_emoji_are_utf16() -> None:
    xml = doc(
        p("Een alinea met een emoji \U0001f600 en nog \U0001f308")
        + '<head rend="h2">Na de emoji</head>'
        + p("Tekst na de kop")
    )
    text, outline = parse_article(xml, "Titel")
    [entry] = outline
    assert entry["char"] == offsets.utf16(text, text.index("Na de emoji"))
    assert entry["char"] == text.index("Na de emoji") + 2  # two astral characters before it
    assert at(text, entry["char"]).startswith("Na de emoji")


def test_a_heading_without_text_under_it_is_dropped() -> None:
    xml = doc(
        p("Begin")
        + '<head rend="h2">Reviews</head>'
        + '<head rend="h2">Het weer</head>'
        + p("Over het weer")
        + '<head rend="h2">Reviews</head>'
    )
    text, outline = parse_article(xml, "Titel")
    assert [o["text"] for o in outline] == ["Het weer"]
    assert "Reviews" not in text


def test_a_heading_with_a_subheading_under_it_stays() -> None:
    xml = doc(
        p("Begin")
        + '<head rend="h2">Sport</head>'
        + '<head rend="h3">Voetbal</head>'
        + p("Over voetbal")
        + '<head rend="h2">Leeg</head>'
        + '<head rend="h3">Ook leeg</head>'
        + '<head rend="h2">Weer</head>'
        + p("Over het weer")
    )
    text, outline = parse_article(xml, "Titel")
    assert [(o["level"], o["text"]) for o in outline] == [
        (2, "Sport"),
        (3, "Voetbal"),
        (2, "Weer"),
    ]
    assert "Sport\n\nVoetbal" in text
    assert "Leeg" not in text and "Ook leeg" not in text


def test_a_heading_left_empty_by_clutter_is_dropped() -> None:
    xml = doc(p("Begin") + '<head rend="h2">Meer</head><p>Lees ook: iets anders</p>')
    text, outline = parse_article(xml, "Titel")
    assert outline == []
    assert "Meer" not in text and "Lees ook" not in text


def test_a_heading_that_ends_in_a_full_stop_is_a_paragraph() -> None:
    # Headings take no closing full stop; a sentence set in a heading tag is a prompt
    # (a call to action or a form label), so it stays as text and leaves the outline.
    xml = doc(
        p("Begin")
        + '<head rend="h2">Schrijf je in voor de brief.</head>'
        + p("Elke week een mail")
        + '<head rend="h2">Wordt vervolgd...</head>'
        + p("Deel twee")
        + '<head rend="h2">Het weer</head>'
        + p("Over het weer")
    )
    text, outline = parse_article(xml, "Titel")
    assert [o["text"] for o in outline] == ["Wordt vervolgd...", "Het weer"]
    assert "Schrijf je in voor de brief.\n\nElke week een mail" in text


@pytest.mark.parametrize(
    "heading",
    [
        "Stap 1.",
        "Hoofdstuk IV.",
        "Fietsen, wandelen etc.",
        "Kabinet valt.",
        "Fietsen, wandelen en zwemmen enz.",
        "Over de zee, het strand o.a.",
        "Brieven van Jan P.",
    ],
)
def test_a_full_stop_heading_that_does_not_read_as_a_sentence_stays(heading: str) -> None:
    # Numbers, Roman numerals, initials, abbreviations and short headlines keep their heading.
    xml = doc(
        p("Begin")
        + f'<head rend="h2">{heading}</head>'
        + p("Tekst")
        + '<head rend="h2">Het weer</head>'
        + p("Over het weer")
        + '<head rend="h2">De zee</head>'
        + p("Over de zee")
    )
    _, outline = parse_article(xml, "Titel")
    assert [o["text"] for o in outline] == [heading, "Het weer", "De zee"]


def test_a_page_that_ends_its_headlines_in_full_stops_keeps_its_outline() -> None:
    heads = [
        "Het kabinet valt over de stikstof.",
        "De Kamer praat er morgen over.",
        "Het weer blijft nog lang slecht.",
    ]
    xml = doc(p("Begin") + "".join(f'<head rend="h2">{h}</head>' + p("Tekst") for h in heads))
    _, outline = parse_article(xml, "Titel")
    assert [o["text"] for o in outline] == heads


def test_a_heading_turned_paragraph_gives_no_text_to_an_empty_heading_above() -> None:
    # The empty heading had no text of its own on the page; the prompt under it does not count.
    xml = doc(
        p("Begin")
        + '<head rend="h2">Doe mee</head>'
        + '<head rend="h3">Wat vond je ervan?</head>'
        + '<head rend="h3">Stuur ons een bericht.</head>'
        + p("Je bericht komt bij de redactie")
    )
    text, outline = parse_article(xml, "Titel")
    assert [o["text"] for o in outline] == ["Doe mee"]
    assert "Wat vond je ervan?" not in text
    assert "Doe mee\n\nStuur ons een bericht." in text


@pytest.mark.parametrize(
    "line",
    [
        "Lees ook: het weer van morgen",
        "Leestip: fietsen in de regen",
        "Lees meer over dit onderwerp",
        "Volg ons op sociale media",
        "Luister ook naar onze podcast",
        "LEES OOK het andere stuk",
    ],
)
def test_lead_in_lines_are_dropped(line: str) -> None:
    xml = doc(p("Begin") + f"<p>{line}</p>" + p("Einde"))
    text, _ = parse_article(xml, "Titel")
    assert line not in text
    assert "Begin" in text and "Einde" in text


def test_link_only_lines_are_dropped_and_links_in_a_sentence_stay() -> None:
    xml = doc(
        p("Begin")
        + '<p>\n      <ref target="https://x.nl/a">Bekijk de foto\'s van het evenement</ref>'
        + "\n    </p>"
        + '<item><ref target="/b">Meer nieuws</ref></item>'
        + '<p>Tekst met <ref target="/q">een link</ref> in het midden van de zin.</p>'
    )
    text, _ = parse_article(xml, "Titel")
    assert "Bekijk" not in text and "Meer nieuws" not in text
    assert "Tekst met een link in het midden van de zin." in text


def test_long_lead_in_and_long_link_paragraphs_stay() -> None:
    long_lead = "Lees ook dit verhaal over de boer die " + LONG
    long_link = '<p><ref target="/x">Een heel lange link ' + LONG + "</ref></p>"
    text, _ = parse_article(doc(p("Begin") + f"<p>{long_lead}</p>" + long_link), "Titel")
    assert long_lead in text
    assert "Een heel lange link" in text


def test_list_items_and_quotes_become_paragraphs() -> None:
    xml = doc(
        p("Begin")
        + '<list rend="ul"><item>Punt een met tekst<list rend="ul"><item>Sub punt twee</item>'
        "</list></item><item>\n<p>Punt drie in een p</p>\n</item></list>"
        + "<quote>Een citaat van iemand die iets zei over het weer</quote>"
        + "<quote><p>Eerste citaat alinea</p><p>Tweede citaat alinea</p></quote>"
        + "<p>Regel een<lb/>Regel twee</p>"
    )
    text, _ = parse_article(xml, "Titel")
    assert text.split("\n\n")[1:] == [
        "Punt een met tekst",
        "Sub punt twee",
        "Punt drie in een p",
        "Een citaat van iemand die iets zei over het weer",
        "Eerste citaat alinea",
        "Tweede citaat alinea",
        "Regel een",
        "Regel twee",
    ]


def test_inline_quote_and_code_stay_in_their_paragraph() -> None:
    xml = doc(
        p("Begin")
        + "<p>Hij zei <quote>dat het plan goed was</quote>, en liep weg.</p>"
        + '<list rend="ul"><item>Een regel met <code>code</code> erin.</item></list>'
    )
    text, _ = parse_article(xml, "Titel")
    assert text.split("\n\n")[1:] == [
        "Hij zei dat het plan goed was, en liep weg.",
        "Een regel met code erin.",
    ]


def test_a_quote_with_paragraphs_inside_an_item_is_still_split() -> None:
    xml = doc('<list rend="ul"><item>Intro<quote><p>Een</p><p>Twee</p></quote>Slot</item></list>')
    text, _ = parse_article(xml, "Titel")
    assert text.split("\n\n") == ["Intro", "Een", "Twee", "Slot"]


def test_a_page_without_headings_keeps_its_paragraphs() -> None:
    words = ["Eerste alinea", "Tweede alinea", "Derde alinea"]
    text, outline = parse_article(doc("".join(p(w) for w in words)), "Titel")
    assert outline == []
    assert text == "\n\n".join(f"{w} {LONG}." for w in words)


def test_bad_xml_raises_parse_error() -> None:
    with pytest.raises(ET.ParseError):
        parse_article("<doc><main><p>kapot", "Titel")


HEADED = """<html><head><title>Het nieuws</title></head><body><article><h1>Het nieuws</h1>
<p>Dit is de eerste alinea van het artikel. Ze bevat genoeg tekst om als inhoud te gelden.</p>
<h2>Het weer</h2>
<p>Het weer wordt morgen mooi, zegt het KNMI in een bericht aan de pers van vandaag.</p>
</article></body></html>"""


def test_url_route_returns_the_outline(monkeypatch: pytest.MonkeyPatch) -> None:
    Net(
        monkeypatch,
        {"example.nl": PUBLIC_IP},
        lambda _: httpx.Response(200, text=HEADED, headers={"content-type": "text/html"}),
    )
    body = post("https://example.nl/nieuws").json()
    assert body["outline"] == [
        {"level": 2, "text": "Het weer", "char": body["text"].index("Het weer")}
    ]


@pytest.mark.parametrize("sep", [" - ", " | ", " \u2013 ", " \u2014 ", " \u00b7 ", " :: "])
def test_a_site_tail_after_the_first_h1_leaves_the_title(sep: str) -> None:
    xml = doc('<head rend="h1">Fietsen  in de regen</head>' + p("Begin"))
    title = f"Fietsen in de regen{sep}Het Fietsblad"
    assert title_from_heading(title, xml, "https://www.fietsblad.nl/a") == "Fietsen in de regen"


def test_a_tail_equal_to_the_site_name_is_cut() -> None:
    xml = doc('<head rend="h1">Het weer</head>' + p("Begin"))
    title = "Het weer - De  Krant"
    assert title_from_heading(title, xml, "https://nieuws.example.org/a", "de krant") == "Het weer"


@pytest.mark.parametrize(
    "title",
    ["Hoofdstuk 3 - De zee", "Hoofdstuk 3 | Het boek over de zee"],
)
def test_a_tail_that_does_not_name_the_site_stays(title: str) -> None:
    xml = doc('<head rend="h1">Hoofdstuk 3</head>' + p("Begin"))
    assert title_from_heading(title, xml, "https://www.boekenplank.nl/a", "Boekenplank") == title


def test_an_interview_tail_stays() -> None:
    xml = doc('<head rend="h1">Interview</head>' + p("Begin"))
    title = "Interview | Jan Peters over de zee"
    assert title_from_heading(title, xml, "https://www.dekrant.nl/a") == title


def test_a_kicker_before_the_h1_is_not_the_heading() -> None:
    xml = doc('<head rend="h3">Binnenland</head><head rend="h1">Kabinet valt</head>' + p("Begin"))
    title = "Binnenland - Kabinet valt"
    assert title_from_heading(title, xml, "https://www.dekrant.nl/a") == title
    assert title_from_heading("Binnenland - De Krant", xml, "https://www.dekrant.nl/a") == (
        "Binnenland - De Krant"
    )


def test_a_title_with_a_separator_stays_when_no_heading_matches() -> None:
    xml = doc('<head rend="h1">Uitslagen van zondag</head>' + p("Begin"))
    url = "https://www.feyenoord.nl/a"
    assert title_from_heading("Ajax - Feyenoord", xml, url) == "Ajax - Feyenoord"
    assert title_from_heading("Ajax - Feyenoord", doc(p("Begin")), url) == "Ajax - Feyenoord"


def test_a_long_tail_after_the_heading_stays() -> None:
    xml = doc('<head rend="h1">Fietsen</head>' + p("Begin"))
    title = "Fietsen - waarom het hele land elke dag de Fietskrant leest"
    assert title_from_heading(title, xml, "https://fietskrant.nl/a") == title


def test_only_the_first_h1_can_replace_the_title() -> None:
    xml = doc('<head rend="h1">Begin</head>' + p("Tekst") + '<head rend="h1">Ajax</head>')
    assert title_from_heading("Ajax - De Krant", xml, "https://dekrant.nl/a") == ("Ajax - De Krant")


def test_url_route_takes_the_heading_when_the_title_adds_the_site(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # trafilatura cleans a <title> against the h1 itself, but not an og:title
    tail = "Het nieuws - Krant"
    page = HEADED.replace(
        "<title>Het nieuws</title>",
        f'<title>{tail}</title><meta property="og:title" content="{tail}">',
    )
    Net(
        monkeypatch,
        {"www.krant.nl": PUBLIC_IP},
        lambda _: httpx.Response(200, text=page, headers={"content-type": "text/html"}),
    )
    body = post("https://www.krant.nl/nieuws").json()
    assert body["title"] == "Het nieuws"
    assert not body["text"].startswith("Het nieuws")
    assert [o["text"] for o in body["outline"]] == ["Het weer"]


def test_unparsable_xml_falls_back_to_plain_text(monkeypatch: pytest.MonkeyPatch) -> None:
    import trafilatura

    real = trafilatura.extract

    def broken_xml(*args, **kwargs):
        if kwargs.get("output_format") == "xml":
            return "<doc><main><p>kapot"
        return real(*args, **kwargs)

    monkeypatch.setattr(trafilatura, "extract", broken_xml)
    Net(monkeypatch, {"example.nl": PUBLIC_IP}, html_ok)
    r = post("https://example.nl/artikel")
    assert r.status_code == 200, r.text
    assert "eerste alinea" in r.json()["text"]
    assert "outline" not in r.json()  # unknown: the app may guess


def test_too_deep_xml_falls_back_to_plain_text(monkeypatch: pytest.MonkeyPatch) -> None:
    import trafilatura

    real = trafilatura.extract
    deep = doc("<list><item>" * 5000 + "diep" + "</item></list>" * 5000)

    def deep_xml(*args, **kwargs):
        return deep if kwargs.get("output_format") == "xml" else real(*args, **kwargs)

    monkeypatch.setattr(trafilatura, "extract", deep_xml)
    Net(monkeypatch, {"example.nl": PUBLIC_IP}, html_ok)
    r = post("https://example.nl/artikel")
    assert r.status_code == 200, r.text
    assert "eerste alinea" in r.json()["text"]
    assert "outline" not in r.json()  # unknown: the app may guess


def test_any_parse_crash_falls_back_to_plain_text(monkeypatch: pytest.MonkeyPatch) -> None:
    from vuurtoren_nlp import extract_url

    def crash(xml: str, title: str):
        raise ValueError("a bug in the parse")

    monkeypatch.setattr(extract_url, "parse_article", crash)
    Net(monkeypatch, {"example.nl": PUBLIC_IP}, html_ok)
    r = post("https://example.nl/artikel")
    assert r.status_code == 200, r.text
    assert "eerste alinea" in r.json()["text"]
    assert "outline" not in r.json()


@pytest.mark.parametrize(
    "line",
    [
        "Lees meerdere boeken per jaar, zegt de expert.",
        "Lees meerjarige plannen goed door, zegt de bank.",
    ],
)
def test_a_lead_in_inside_a_longer_word_stays(line: str) -> None:
    text, _ = parse_article(doc(p("Begin") + f"<p>{line}</p>"), "Titel")
    assert line in text

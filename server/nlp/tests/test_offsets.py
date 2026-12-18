from vuurtoren_nlp.offsets import utf16


def test_utf16_counts_astral_characters_twice():
    assert utf16("😀 a", 2) == 3
    assert utf16("abc", 2) == 2

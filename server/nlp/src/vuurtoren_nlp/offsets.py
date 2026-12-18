def utf16(text: str, i: int) -> int:
    """UTF-16 offset of code point index ``i`` in ``text`` (the app counts in UTF-16 code units)."""
    return len(text[:i].encode("utf-16-le")) // 2

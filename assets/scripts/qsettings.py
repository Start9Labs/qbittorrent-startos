"""QSettings INI string values used by qBittorrent's paths."""
import os
import re

ESCAPES = {
    "a": "\a",
    "b": "\b",
    "f": "\f",
    "n": "\n",
    "r": "\r",
    "t": "\t",
    "v": "\v",
    '"': '"',
    "'": "'",
    "?": "?",
    "\\": "\\",
}
ENCODE_ESCAPES = {value: "\\" + key for key, value in ESCAPES.items()}


def ini_string(value):
    out = []
    escape_hex = False
    for char in value:
        if ord(char) < 32 or (escape_hex and char in "0123456789abcdefABCDEF"):
            out.append(ENCODE_ESCAPES.get(char, f"\\x{ord(char):x}"))
            escape_hex = char not in ENCODE_ESCAPES
        else:
            out.append(ENCODE_ESCAPES.get(char, char))
            escape_hex = False
    return '"' + "".join(out) + '"'


def ini_strings(raw):
    values = []
    chars = []
    quoted = False
    had_quotes = False
    at = 0
    while at < len(raw):
        char = raw[at]
        at += 1
        if char == "\\":
            if at == len(raw):
                break
            escape = re.match(r"x([0-9a-fA-F]+)|([0-7]+)", raw[at:])
            if escape:
                digits = escape.group(1) or escape.group(2)
                chars.append(chr(int(digits, 16 if escape.group(1) else 8) & 0xFFFF))
                at += len(escape.group())
            else:
                chars.append(ESCAPES.get(raw[at], ""))
                at += 1
        elif char == '"':
            quoted = not quoted
            had_quotes = True
            if not quoted:
                while at < len(raw) and raw[at] in " \t":
                    at += 1
        elif char == "," and not quoted:
            value = "".join(chars)
            values.append(value if had_quotes else value.rstrip(" \t"))
            chars = []
            had_quotes = False
        elif not quoted and not chars and char in " \t":
            continue
        else:
            chars.append(char)
    value = "".join(chars)
    values.append(value if had_quotes else value.rstrip(" \t"))
    return [
        value.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "surrogatepass")
        for value in values
    ]


if __name__ == "__main__":
    print(ini_string(os.environ["QBT_RAW_VALUE"]))

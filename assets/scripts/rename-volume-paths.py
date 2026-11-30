#!/usr/bin/env python3
"""Rewrite the paths qBittorrent has recorded after a shared volume is renamed.

Usage: rename-volume-paths.py '{"/mnt/volumes/Old": "/mnt/volumes/New", ...}'

A shared volume is mounted under its name, so renaming it in StartOS moves
every file on it to a new path. qBittorrent keeps absolute paths in each
torrent's resume data, in its categories, watched folders and RSS rules, and
in qBittorrent.conf; left alone, every torrent on the volume would come up
"missing files". Run before qBittorrent starts, as root; nothing on disk is
moved, only the recorded paths change.
"""
import glob
import json
import os
import sys

PROFILE = "/config/qBittorrent"
RENAMES = json.loads(sys.argv[1])


def moved(path):
    """The path under its volume's new name, or None when it is not affected."""
    for old, new in RENAMES.items():
        if path == old or path.startswith(old + "/"):
            return new + path[len(old) :]
    return None


def moved_bytes(raw):
    try:
        path = moved(raw.decode("utf-8"))
    except UnicodeDecodeError:
        return None
    return None if path is None else path.encode("utf-8")


def replace(path, data):
    """Write `data` over `path`, keeping its owner and mode."""
    stat = os.stat(path)
    tmp = path + ".volume-rename"
    with open(tmp, "wb") as out:
        out.write(data)
    os.chown(tmp, stat.st_uid, stat.st_gid)
    os.chmod(tmp, stat.st_mode & 0o7777)
    os.replace(tmp, path)


# --- bencode: values keep their type, dicts keep their key order -------------


def decode(data, at=0):
    lead = data[at : at + 1]
    if lead == b"i":
        end = data.index(b"e", at)
        return int(data[at + 1 : end]), end + 1
    if lead == b"l":
        at += 1
        items = []
        while data[at : at + 1] != b"e":
            item, at = decode(data, at)
            items.append(item)
        return items, at + 1
    if lead == b"d":
        at += 1
        pairs = {}
        while data[at : at + 1] != b"e":
            key, at = decode(data, at)
            pairs[key], at = decode(data, at)
        return pairs, at + 1
    colon = data.index(b":", at)
    end = colon + 1 + int(data[at:colon])
    return data[colon + 1 : end], end


def encode(value):
    if isinstance(value, int):
        return b"i%de" % value
    if isinstance(value, bytes):
        return b"%d:%s" % (len(value), value)
    if isinstance(value, list):
        return b"l" + b"".join(encode(item) for item in value) + b"e"
    return b"d" + b"".join(encode(k) + encode(v) for k, v in value.items()) + b"e"


RESUME_PATH_KEYS = (b"save_path", b"qBt-savePath", b"qBt-downloadPath")


def rewrite_resume(data):
    """Bencoded resume data with its paths moved, or None when none changed."""
    resume, _ = decode(data)
    changed = False
    for key in RESUME_PATH_KEYS:
        path = resume.get(key)
        new = moved_bytes(path) if isinstance(path, bytes) else None
        if new is not None:
            resume[key] = new
            changed = True
    return encode(resume) if changed else None


# --- JSON: any string or key that is an affected path -----------------------


def rewrite_json(value):
    if isinstance(value, str):
        return moved(value) or value
    if isinstance(value, list):
        return [rewrite_json(item) for item in value]
    if isinstance(value, dict):
        return {(moved(k) or k): rewrite_json(v) for k, v in value.items()}
    return value


def main():
    count = 0

    for path in glob.glob(f"{PROFILE}/BT_backup/*.fastresume"):
        with open(path, "rb") as f:
            data = rewrite_resume(f.read())
        if data is not None:
            replace(path, data)
            count += 1

    for path in (
        f"{PROFILE}/categories.json",
        f"{PROFILE}/watched_folders.json",
        f"{PROFILE}/rss/download_rules.json",
    ):
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as f:
            before = json.load(f)
        after = rewrite_json(before)
        if after != before:
            replace(path, json.dumps(after, indent=4).encode("utf-8"))
            count += 1

    conf = f"{PROFILE}/qBittorrent.conf"
    if os.path.exists(conf):
        with open(conf, encoding="utf-8") as f:
            lines = f.read().split("\n")
        out = []
        for line in lines:
            key, eq, value = line.partition("=")
            new = moved(value) if eq else None
            out.append(line if new is None else key + eq + new)
        if out != lines:
            replace(conf, "\n".join(out).encode("utf-8"))
            count += 1

    for old, new in RENAMES.items():
        print(f"Shared volume renamed: {old} -> {new}")
    print(f"Updated the recorded paths in {count} file(s)")


main()

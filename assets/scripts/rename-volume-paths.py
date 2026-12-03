#!/usr/bin/env python3
"""Synchronize recorded shared-volume paths before qBittorrent starts, as root.

The argument contains `known` names, desired `names`, and old-to-new `renames`.
The caller persists each returned name map and repeats until `done` is true.
A durable journal replays prepared results rather than renaming them again.
The acknowledged journal remains available to recover a lost history write.
"""
import base64
from contextlib import closing
import glob
import json
import os
import sqlite3
import sys

from qsettings import ini_string, ini_strings

PROFILE = "/config/qBittorrent"
JOURNAL = "/config/.volume-rename.json"
REQUEST = json.loads(sys.argv[1])
RENAMES = REQUEST["renames"]
BACKUP_DB = f"{PROFILE}/BackupTorrentFiles.db"
BACKUP_TABLE = "QBT_KeyValueDataStorage_BackupTorrentFiles"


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
    """Durably replace a file, preserving an existing owner and mode."""
    stat = os.stat(path) if os.path.exists(path) else None
    tmp = path + ".volume-rename"
    with open(tmp, "wb") as out:
        out.write(data)
        os.chown(
            tmp,
            stat.st_uid if stat else os.getuid(),
            stat.st_gid if stat else os.getgid(),
        )
        os.chmod(tmp, (stat.st_mode & 0o7777) if stat else 0o600)
        out.flush()
        os.fsync(out.fileno())
    os.replace(tmp, path)
    directory = os.open(os.path.dirname(path), os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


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


def rewrite_conf(data):
    lines = data.split("\n")
    out = []
    for line in lines:
        key, eq, value = line.partition("=")
        if not eq:
            out.append(line)
            continue
        before = ini_strings(value)
        after = [moved(path) or path for path in before]
        out.append(
            line if before == after else key + eq + ", ".join(map(ini_string, after))
        )
    return None if out == lines else "\n".join(out).encode("utf-8")


def backup_updates():
    if not os.path.exists(BACKUP_DB):
        return []
    with closing(sqlite3.connect(BACKUP_DB)) as db:
        if not db.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            (BACKUP_TABLE,),
        ).fetchone():
            return []
        return [
            [row_id, new]
            for row_id, value in db.execute(f'SELECT id, value FROM "{BACKUP_TABLE}"')
            if isinstance(value, str) and (new := moved(value)) is not None
        ]


def prepare():
    plan = {"names": REQUEST["names"], "committed": False, "files": [], "backups": []}

    def add(path, data):
        if data is not None:
            plan["files"].append([path, base64.b64encode(data).decode("ascii")])

    if RENAMES:
        for path in glob.glob(f"{PROFILE}/BT_backup/*.fastresume"):
            with open(path, "rb") as f:
                add(path, rewrite_resume(f.read()))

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
                add(path, json.dumps(after, indent=4).encode("utf-8"))

        conf = f"{PROFILE}/qBittorrent.conf"
        if os.path.exists(conf):
            with open(conf, encoding="utf-8") as f:
                add(conf, rewrite_conf(f.read()))
        plan["backups"] = backup_updates()
    plan["message"] = (
        "\n".join(
            [
                f"Shared volume path changed: {old} -> {new}"
                for old, new in RENAMES.items()
            ]
            + [
                f"Updated the recorded paths in {len(plan['files'])} file(s) "
                f"and {len(plan['backups'])} backup record(s)"
            ]
        )
        if plan["files"] or plan["backups"]
        else ""
    )
    return plan


def apply(plan):
    for path, data in plan["files"]:
        replace(path, base64.b64decode(data))
    if plan["backups"]:
        with closing(sqlite3.connect(BACKUP_DB)) as db:
            db.execute("PRAGMA synchronous = FULL")
            with db:
                db.executemany(
                    f'UPDATE "{BACKUP_TABLE}" SET value = ? WHERE id = ?',
                    [(value, row_id) for row_id, value in plan["backups"]],
                )


def save_plan(plan):
    replace(JOURNAL, json.dumps(plan).encode("utf-8"))


def result(plan, done):
    return {
        "names": plan["names"],
        "done": done,
        "message": "" if done else plan["message"],
    }


def main():
    if os.path.exists(JOURNAL):
        with open(JOURNAL, encoding="utf-8") as f:
            plan = json.load(f)
        if not plan["committed"]:
            if REQUEST["known"] != plan["names"]:
                apply(plan)
                return result(plan, False)
            plan["committed"] = True
            save_plan(plan)
        if REQUEST["known"] != plan["names"]:
            return {"names": plan["names"], "done": False, "message": ""}
    if REQUEST["known"] == REQUEST["names"]:
        return {"names": REQUEST["names"], "done": True, "message": ""}
    plan = prepare()
    save_plan(plan)
    apply(plan)
    return result(plan, False)


print(json.dumps(main()))

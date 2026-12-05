import os
from pathlib import Path
import sys


def prepare_dir(path, uid, gid):
    """Create and take ownership of a directory without following symlinks."""
    parts = Path(path).parts
    if len(parts) < 2 or parts[0] != "/" or ".." in parts:
        raise ValueError("Expected an absolute directory path without '..'")

    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open("/", flags)
    try:
        for part in parts[1:]:
            try:
                child = os.open(part, flags, dir_fd=fd)
            except FileNotFoundError:
                try:
                    os.mkdir(part, dir_fd=fd)
                except FileExistsError:
                    pass
                child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        try:
            os.fchown(fd, uid, gid)
        except OSError:
            # CIFS volumes do not support changing ownership.
            pass
    finally:
        os.close(fd)


uid, gid = map(int, sys.argv[1:3])
for path in sys.argv[3:]:
    try:
        prepare_dir(path, uid, gid)
    except (OSError, ValueError) as error:
        raise SystemExit(f"Cannot prepare {path}: {error}")

"""Atomic JSON replacement for cooperating controller writers; no runtime effects."""
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile


class StateWriteError(RuntimeError):
    pass


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def replace_json(path, expected_sha256, value):
    # Encode before opening any destination: encoding failures must not truncate state.
    try:
        encoded = (json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + '\n').encode('utf-8')
        json.loads(encoded)
    except Exception:
        raise StateWriteError('encode_failed') from None
    path = Path(path).absolute()
    lock = path.with_name('.' + path.name + '.writer.lock')
    descriptor = None
    temporary = None
    stage = 'lock'
    try:
        descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        owned_lock = os.fstat(descriptor)
        stage = 'preimage'
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise StateWriteError('state_not_regular')
        original = path.read_bytes()
        before = _digest(original)
        if before != expected_sha256:
            raise StateWriteError('preimage_changed')
        backup = path.with_name(path.name + '.' + before + '.bak')
        stage = 'backup'
        try:
            with backup.open('xb') as stream:
                stream.write(original)
                stream.flush()
                os.fsync(stream.fileno())
        except FileExistsError:
            pass
        if backup.is_symlink() or not backup.is_file() or backup.read_bytes() != original:
            raise StateWriteError('backup_mismatch')
        stage = 'temporary'
        fd, name = tempfile.mkstemp(prefix='.' + path.name + '-', suffix='.tmp', dir=path.parent)
        temporary = Path(name)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(encoded)
            stream.flush()
            os.fsync(stream.fileno())
        if temporary.is_symlink() or temporary.read_bytes() != encoded or json.loads(temporary.read_bytes()) != value:
            raise StateWriteError('temporary_mismatch')
        current = path.lstat()
        if (current.st_dev, current.st_ino) != (info.st_dev, info.st_ino) or path.read_bytes() != original:
            raise StateWriteError('preimage_changed')
        stage = 'replace'
        os.replace(temporary, path)
        temporary = None
        stage = 'readback'
        if path.is_symlink() or path.read_bytes() != encoded:
            raise StateWriteError('readback_mismatch')
        return {'beforeSha256': before, 'afterSha256': _digest(encoded), 'backup': str(backup)}
    except StateWriteError:
        raise
    except Exception:
        raise StateWriteError(stage + '_failed') from None
    finally:
        if temporary is not None and temporary.exists() and not temporary.is_symlink():
            temporary.unlink()
        if descriptor is not None:
            os.close(descriptor)
            try:
                current = lock.lstat()
                if (current.st_dev, current.st_ino) == (owned_lock.st_dev, owned_lock.st_ino):
                    lock.unlink()
            except FileNotFoundError:
                pass

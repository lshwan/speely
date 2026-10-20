"""Read only the dedicated Speely simulator's IndexedDB after remote deletion.
This does not query Keychain or claim physical-device erasure.
"""

import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess

udid = '289C949B-D212-4938-B4D2-2B8B795B413E'
report_path = Path('reports/ios-remote-deletion-eval.json')
report = json.loads(report_path.read_text())
erasure = report.get('remoteErasure', {})
owner = erasure.get('ownerId')
assert erasure.get('completed') is True and isinstance(owner, str)
import uuid

assert str(uuid.UUID(owner)) == owner
assert report['summary']['passedTests'] == 1 and report['summary']['failedTests'] == 0
container = Path(
    subprocess.check_output(
        ['xcrun', 'simctl', 'get_app_container', udid, 'app.speely.diary', 'data'], text=True
    ).strip()
)
assert udid in str(container) and container.is_dir()
expected = {
    'speely-manual-drafts',
    'speely-import-drafts',
    'speely-design-drafts',
    'speely-import-outbox',
    'speely-design-save-requests',
}
results = {}


def decode_key(encoded):
    # Observed WebKit string IDB key encoding: tag + UTF-16 unit count + payload.
    assert encoded[:2] == bytes([0, 96])
    count = int.from_bytes(encoded[2:6], 'little')
    assert len(encoded[6:]) == count * 2
    return encoded[6:].decode('utf-16le')


for path in container.glob('Library/WebKit/**/IndexedDB.sqlite3'):
    connection = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
    try:
        connection.execute('BEGIN')
        metadata = dict(connection.execute('SELECT key,value FROM IDBDatabaseInfo'))
        name = metadata['DatabaseName']
        if name not in expected:
            continue
        assert name not in results, 'Ambiguous duplicated origin database'
        rows = connection.execute(
            'SELECT o.name,hex(r.key),r.value FROM Records r JOIN ObjectStoreInfo o ON o.id=r.objectStoreID'
        ).fetchall()
        keys = [decode_key(bytes.fromhex(key)) for store, key, value in rows if store == 'keys']
        # Check record addresses plus both common serialized string encodings.
        owner_records = [
            1
            for store, key, value in rows
            if store != 'keys'
            and (
                owner in decode_key(bytes.fromhex(key))
                or owner.encode() in bytes(value)
                or owner.encode('utf-16le') in bytes(value)
            )
        ]
        assert owner not in keys, 'Owner encryption key retained in IndexedDB'
        assert 'deleted:' + owner in keys, 'Deletion marker missing'
        assert not owner_records, 'Owner record retained'
        results[name] = {
            'ownerRecords': 0,
            'ownerKeyAbsent': True,
            'deletionMarkerPresent': True,
            'otherRecords': sum(store != 'keys' for store, key, value in rows),
        }
    finally:
        connection.close()
assert set(results) == expected
output = {
    'scope': 'Dedicated simulator IndexedDB addresses and serialized owner markers after actual remote deletion; not Keychain or forensic wipe',
    'sourceReportSha256': hashlib.sha256(report_path.read_bytes()).hexdigest(),
    'ownerSha256': hashlib.sha256(owner.encode()).hexdigest(),
    'databases': results,
    'verifierSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
}
Path('reports/ios-erased-storage-verification.json').write_text(json.dumps(output, indent=2) + '\n')
print(
    'All five IndexedDB stores: owner records absent, owner keys absent, deletion markers present'
)

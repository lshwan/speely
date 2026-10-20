"""Read only the dedicated Speely simulator's IndexedDB after remote deletion.
This does not query Keychain or claim physical-device erasure.
"""

import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import uuid

SIMULATOR_UDID = '289C949B-D212-4938-B4D2-2B8B795B413E'
APP_BUNDLE_ID = 'app.speely.diary'
SOURCE_REPORT_PATH = Path('reports/ios-remote-deletion-eval.json')
OUTPUT_PATH = Path('reports/ios-erased-storage-verification.json')
EXPECTED_DATABASES = {
    'speely-manual-drafts',
    'speely-import-drafts',
    'speely-design-drafts',
    'speely-import-outbox',
    'speely-design-save-requests',
}
KEY_STORE = 'keys'
WEBKIT_STRING_KEY_TAG = bytes([0, 96])
STRING_KEY_HEADER_BYTES = 6
RECORDS_QUERY = (
    'SELECT o.name,hex(r.key),r.value FROM Records r JOIN ObjectStoreInfo o ON o.id=r.objectStoreID'
)
SCOPE = (
    'Dedicated simulator IndexedDB addresses and serialized owner markers after actual remote '
    'deletion; not Keychain or forensic wipe'
)


def erased_owner_id(source_report: dict) -> str:
    """The owner the passing remote-deletion run erased."""
    erasure = source_report.get('remoteErasure', {})
    owner = erasure.get('ownerId')
    assert erasure.get('completed') is True and isinstance(owner, str)
    assert str(uuid.UUID(owner)) == owner
    assert (
        source_report['summary']['passedTests'] == 1
        and source_report['summary']['failedTests'] == 0
    )
    return owner


def app_data_container() -> Path:
    container = Path(
        subprocess.check_output(
            ['xcrun', 'simctl', 'get_app_container', SIMULATOR_UDID, APP_BUNDLE_ID, 'data'],
            text=True,
        ).strip()
    )
    assert SIMULATOR_UDID in str(container) and container.is_dir()
    return container


def decode_key(encoded):
    # Observed WebKit string IDB key encoding: tag + UTF-16 unit count + payload.
    assert encoded[:2] == WEBKIT_STRING_KEY_TAG
    unit_count = int.from_bytes(encoded[2:STRING_KEY_HEADER_BYTES], 'little')
    payload = encoded[STRING_KEY_HEADER_BYTES:]
    assert len(payload) == unit_count * 2
    return payload.decode('utf-16le')


def mentions_owner(owner: str, hex_key: str, value) -> bool:
    """Checks the record address plus both common serialized string encodings."""
    return (
        owner in decode_key(bytes.fromhex(hex_key))
        or owner.encode() in bytes(value)
        or owner.encode('utf-16le') in bytes(value)
    )


def check_database(rows: list, owner: str) -> dict:
    keys = [
        decode_key(bytes.fromhex(hex_key)) for store, hex_key, value in rows if store == KEY_STORE
    ]
    owner_record_count = sum(
        1
        for store, hex_key, value in rows
        if store != KEY_STORE and mentions_owner(owner, hex_key, value)
    )
    assert owner not in keys, 'Owner encryption key retained in IndexedDB'
    assert 'deleted:' + owner in keys, 'Deletion marker missing'
    assert not owner_record_count, 'Owner record retained'
    return {
        'ownerRecords': 0,
        'ownerKeyAbsent': True,
        'deletionMarkerPresent': True,
        'otherRecords': sum(store != KEY_STORE for store, hex_key, value in rows),
    }


def check_databases(container: Path, owner: str) -> dict:
    results = {}
    for path in container.glob('Library/WebKit/**/IndexedDB.sqlite3'):
        connection = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
        try:
            connection.execute('BEGIN')
            metadata = dict(connection.execute('SELECT key,value FROM IDBDatabaseInfo'))
            name = metadata['DatabaseName']
            if name not in EXPECTED_DATABASES:
                continue

            assert name not in results, 'Ambiguous duplicated origin database'
            rows = connection.execute(RECORDS_QUERY).fetchall()
            results[name] = check_database(rows, owner)
        finally:
            connection.close()

    assert set(results) == EXPECTED_DATABASES
    return results


def main() -> None:
    source_report = json.loads(SOURCE_REPORT_PATH.read_text())
    owner = erased_owner_id(source_report)
    container = app_data_container()
    results = check_databases(container, owner)

    output = {
        'scope': SCOPE,
        'sourceReportSha256': hashlib.sha256(SOURCE_REPORT_PATH.read_bytes()).hexdigest(),
        'ownerSha256': hashlib.sha256(owner.encode()).hexdigest(),
        'databases': results,
        'verifierSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
    }
    OUTPUT_PATH.write_text(json.dumps(output, indent=2) + '\n')
    print(
        'All five IndexedDB stores: owner records absent, owner keys absent, deletion markers present'
    )


if __name__ == '__main__':
    main()

"""Fail closed on xUnit collections without reviewed class-level isolation."""
import re


INTEGRATION_DIR = 'tests/backend/BHome.IntegrationTests'
# Meter OCR's sole reviewed explicit collection was retired. New explicit
# collections require review before class-level sharding can be enabled.
EXPLICIT = re.compile(r'(?:\[|,)\s*(?:global::)?(?:Xunit\.)?Collection(?:Definition)?(?:Attribute)?\s*(?:\(|\])')


def assert_reviewed_collections(root):
    for source in sorted((root / INTEGRATION_DIR).rglob('*.cs')):
        if EXPLICIT.search(source.read_text(encoding='utf-8-sig')):
            raise ValueError('Review explicit xUnit collection before sharding: ' + str(source))
    return []

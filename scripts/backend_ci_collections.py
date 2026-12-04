"""Fail closed on xUnit collections without reviewed class-level isolation."""
import re


INTEGRATION_DIR = 'tests/backend/BHome.IntegrationTests'
REVIEWED_FILE = INTEGRATION_DIR + '/Ocr/MeterTrainingPpCandidateTests.cs'
EXPLICIT = re.compile(r'(?:\[|,)\s*(?:global::)?(?:Xunit\.)?Collection(?:Definition)?(?:Attribute)?\s*(?:\(|\])')

# One empty definition and one member class, with no collection fixture.
# Each shard runs in its own process; xUnit still serializes this collection
# against other classes in its shard. Any additional member or changed
# declaration must be reviewed before enabling class-level sharding.
REVIEWED_DECLARATIONS = re.compile(
    r'^\[CollectionDefinition\("Isolated PP candidate", DisableParallelization = true\)\]\s*\n'
    r'public sealed class IsolatedPpCandidateCollection \{ \}\s*\n'
    r'\[Collection\("Isolated PP candidate"\)\]\s*\n'
    r'public sealed class MeterTrainingPpCandidateTests : IDisposable\s*\n\{', re.MULTILINE)


def assert_reviewed_collections(root):
    reviewed = []
    for source in sorted((root / INTEGRATION_DIR).rglob('*.cs')):
        contents = source.read_text(encoding='utf-8-sig')
        matches = list(EXPLICIT.finditer(contents))
        if not matches:
            continue
        relative = source.relative_to(root).as_posix()
        declaration = REVIEWED_DECLARATIONS.search(contents)
        if (relative != REVIEWED_FILE or declaration is None or len(matches) != 2
                or any(not declaration.start() <= match.start() < declaration.end() for match in matches)):
            raise ValueError('Review explicit xUnit collection before sharding: ' + str(source))
        reviewed.append(relative)
    return reviewed

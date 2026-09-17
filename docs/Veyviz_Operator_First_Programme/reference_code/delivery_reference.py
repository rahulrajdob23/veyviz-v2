"""Small memory-only test model of required receipt semantics.
Not a database implementation, not a load test. Retaining the entire map here
makes reordering/conflicting retry behavior explicit. Production uses approved
retention, bounded pending ranges, durable records and epoch/lease ownership.
"""
from dataclasses import dataclass, field
from hashlib import sha256
import json

def canonical_fingerprint(value):
    # ASCII/integer-only fixtures. Cross-language canonicalization must be formally
    # locked; json.dumps is not a claim to implement RFC8785 for all JSON numbers.
    return sha256(json.dumps(value, sort_keys=True, separators=(',', ':'),
                              ensure_ascii=False, allow_nan=False).encode()).hexdigest()

@dataclass
class Receipts:
    contiguous: int = 0
    digests: dict = field(default_factory=dict)
    def accept(self, sequence, body):
        if sequence <= 0: raise ValueError('sequence starts at1 inside a new generation')
        digest = canonical_fingerprint(body)
        if sequence in self.digests:
            if self.digests[sequence] != digest: raise ValueError('identity_content_conflict')
            return 'duplicate'
        self.digests[sequence] = digest
        while self.contiguous + 1 in self.digests: self.contiguous += 1
        return 'applied'

def same_accessory_match(accessories, wanted_type, wanted_color):
    return any(a['type'] == wanted_type and wanted_color in a['colors'] for a in accessories)

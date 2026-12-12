"""Ad creative/copy generator: Meta ad copy variants and concept briefs from a campaign brief.

Generation is deterministic templates first, with an optional LLM step on top; the LLM is
never required to import or run this package. Every headline, primary text and description is
checked against :data:`META_LIMITS` before it is returned, and concept briefs are text
descriptions only - no asset URLs, no bytes. Nothing in this package calls a live ads API or
uploads anything; output is a draft for a human to review and enter by hand.
"""

from .errors import CopyLimitError, CopyValidationError, CreativeError, CreativeInputError
from .generator import NO_LLM_CREATIVE_WARNING, generate_creative
from .limits import META_LIMITS, MetaCopyLimits, Policy, enforce
from .models import AdSetCreative, ConceptBrief, CopyField, CopyVariant, CreativeSet
from .templates import build_raw

__all__ = [
    "META_LIMITS",
    "NO_LLM_CREATIVE_WARNING",
    "AdSetCreative",
    "ConceptBrief",
    "CopyField",
    "CopyLimitError",
    "CopyValidationError",
    "CopyVariant",
    "CreativeError",
    "CreativeInputError",
    "CreativeSet",
    "MetaCopyLimits",
    "Policy",
    "build_raw",
    "enforce",
    "generate_creative",
]

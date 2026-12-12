"""Meta copy length limits and the ``truncate`` / ``reject`` enforcement policy.

These are *recommended lengths before Meta cuts the text off*, **not hard platform caps**.
Two third-party guides are cited below, and they do not say quite the same thing, so each
figure is attributed to the source that actually states it:

* https://lookatyouradcopy.com/meta-ad-character-limits/ - the source of the flat defaults
  used here: "primary text: 125 characters, headline: 40, description: 30", and up to 5
  primary texts / 5 headlines / 5 descriptions per ad, which Meta mixes per person. That page
  presents them as recommended lengths, not hard caps.
* https://www.facebook.com/business/ads-guide/update/image - Meta's own Ads Guide for a
  Facebook Feed image ad gives "Primary Text: 50-150 characters" and "Headline: 27
  characters", with no description figure on that page. The 27-character Facebook Feed
  headline is a stricter option than the 40 used here: pass
  ``MetaCopyLimits(headline=27)`` if the feed headline is the placement that matters.
* https://adspreview.us/guides/facebook-ads-character-limits - primary text 125 characters
  recommended; a headline **range** of 27-40, because Facebook Feed shows about 27 characters
  before cutting off, Instagram shows 40, and Reels goes up to 55; description 25-30
  recommended. So the default ``headline=40`` is the top (loosest) end of that range, and 27
  is the Feed-safe choice - the same ``MetaCopyLimits(headline=27)`` call as above.

The *hard* technical maximums reported by
https://adspreview.us/guides/facebook-ads-character-limits are 63,206 characters for primary
text, 255 for headline and 200 for description. Meta's own Ads Guide states none of these and
no official Meta source confirming them could be found for this issue, so they are
third-party figures only: **no hard cap is enforced** by this module. The defaults below are
recommended lengths a caller can tighten or loosen per field through
:class:`MetaCopyLimits`.

**Length counting.** Length is ``len(str)``: Unicode code points. That is what Meta's own
counter is closest to, but it counts an emoji with a variation selector or a
zero-width-joiner family sequence as several characters, and a combining accent as two. Copy
made only of such grapheme clusters can therefore look shorter to a human than it is to this
module. Truncation happens at code-point boundaries and can split a grapheme cluster, so
prefer plain text with ordinary punctuation for anything near the limit.
"""

from __future__ import annotations

import string
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .errors import CopyLimitError, CopyValidationError

__all__ = ["META_LIMITS", "MetaCopyLimits", "Policy", "enforce", "normalize"]

Policy = Literal["truncate", "reject"]

#: Appended to truncated copy. U+2026 is a single code point, so it costs exactly 1.
ELLIPSIS = "…"

_STRIP_ALONGSIDE_ELLIPSIS = string.punctuation + ELLIPSIS

_WHITESPACE = " \t\n\r\v\f"


class MetaCopyLimits(BaseModel):
    """Per-field recommended copy lengths and the per-field variant budget.

    The defaults are the recommended lengths from
    https://lookatyouradcopy.com/meta-ad-character-limits/ (see the module docstring) - not
    hard caps, and not a figure every source agrees on: adspreview.us gives the headline as a
    27-40 range rather than a flat 40, and Meta's own Ads Guide lists 27 for a Facebook Feed
    headline. Every field is overridable, so a caller that cares about one placement -
    Facebook Feed's 27-character headline, say - can tighten the default without forking the
    module.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    primary_text: int = Field(default=125, ge=1)
    headline: int = Field(default=40, ge=1)
    description: int = Field(default=30, ge=1)
    max_variants_per_field: int = Field(default=5, ge=1)

    def limit_for(self, field: str) -> int:
        """Recommended length for ``field`` (``primary_text`` / ``headline`` / ``description``)."""
        try:
            return int(getattr(self, field))
        except AttributeError as exc:
            raise CopyValidationError(f"unknown copy field {field!r}") from exc


META_LIMITS = MetaCopyLimits()


def normalize(text: str) -> str:
    """Strip the ends and collapse every run of whitespace to one space.

    Public because callers that compare two pieces of copy - to spot duplicates, or to record
    the pre-truncation length - need exactly the form :func:`enforce` works in.
    """
    return " ".join(text.split())


def _truncate(text: str, limit: int) -> str:
    """Cut ``text`` to at most ``limit`` characters, ending with an ellipsis.

    The body is cut at the last word boundary that fits in ``limit - 1`` characters (the
    ellipsis takes the last one); trailing spaces and punctuation are dropped so the result
    does not read ``"hello,…"``. With no usable word boundary the cut is hard at
    ``limit - 1``. Either way the result is 1 to ``limit`` characters long.
    """
    budget = limit - 1
    head = text[:budget]
    split = head.rfind(" ")
    if split > 0:
        # Cut after the last space that is not itself the first character, so the word the
        # budget fell inside is dropped whole rather than cut in half.
        body = head[:split]
    else:
        # No usable word boundary in the budget, so cut hard at ``budget``.
        body = head
    body = body.rstrip(_WHITESPACE + _STRIP_ALONGSIDE_ELLIPSIS)
    if not body:
        # Nothing survived the word boundary; a bare ellipsis is still within 1..limit.
        return ELLIPSIS
    return body + ELLIPSIS


def enforce(
    text: str,
    limit: int,
    *,
    policy: Policy,
    field: str = "copy",
) -> str:
    """Return ``text`` normalized and within ``limit`` characters, per ``policy``.

    ``policy="truncate"`` cuts over-long text at a word boundary and appends ``"…"``;
    ``policy="reject"`` raises :class:`CopyLimitError` instead. Text that already fits is
    returned unchanged (apart from whitespace normalization). Blank text and a non-positive
    ``limit`` raise :class:`CopyValidationError`.
    """
    if limit < 1:
        raise CopyValidationError(f"{field} limit must be at least 1 character, got {limit}")
    if policy not in ("truncate", "reject"):
        raise CopyValidationError(f"unknown copy policy {policy!r}")

    normalized = normalize(text)
    if not normalized:
        raise CopyValidationError(f"{field} copy is blank")
    if len(normalized) <= limit:
        return normalized
    if policy == "reject":
        raise CopyLimitError(field=field, limit=limit, length=len(normalized))
    return _truncate(normalized, limit)

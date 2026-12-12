"""Regression tests on the citations in the :mod:`ads_pilot_engine.creative.limits` docstring.

An earlier revision of that docstring claimed figures its cited sources do not support: a
"~3,000" character primary-text maximum sourced to a blog post that was never re-verified,
and a flat headline figure presented as though every source agreed on it. These tests read
the rendered module docstring (``limits.__doc__``, so the checks survive a reformat) and pin
the corrected claims down so the same overstatement cannot creep back in.

They assert on the *docstring text*, not on any runtime behaviour: the numbers the module
enforces are unchanged and are covered by ``test_creative_constraints.py``.
"""

from __future__ import annotations

import re

from ads_pilot_engine.creative import limits as limits_module
from ads_pilot_engine.creative.limits import META_LIMITS, MetaCopyLimits


def docstring() -> str:
    """The module docstring, lower-cased for case-insensitive substring checks."""
    assert limits_module.__doc__ is not None, "creative.limits must keep a module docstring"
    return limits_module.__doc__.lower()


# --------------------------------------------------------------------------------------
# Removed claims - the reason this regression test exists
# --------------------------------------------------------------------------------------


def test_no_unsupported_three_thousand_character_figure() -> None:
    """No verified source supports a ~3,000-character primary-text limit."""
    doc = docstring()
    assert "3,000" not in doc
    assert "3000" not in doc


def test_no_adnabu_citation() -> None:
    """The blog.adnabu.com figures were not re-verified, so that citation is gone."""
    assert "adnabu" not in docstring()


# --------------------------------------------------------------------------------------
# The technical maximums that *are* sourced
# --------------------------------------------------------------------------------------


def test_the_sourced_technical_maximum_is_present() -> None:
    assert "63,206" in docstring()


def test_the_docstring_denies_an_official_source_for_hard_maximums() -> None:
    """The technical maxima are third-party figures, and no hard cap is enforced."""
    doc = docstring()
    assert "no hard cap" in doc
    assert "official" in doc


# --------------------------------------------------------------------------------------
# Headline is a range, not a flat 40 - and 40 is its top end
# --------------------------------------------------------------------------------------


def test_adspreview_citation_is_present() -> None:
    assert "adspreview" in docstring()


def test_headline_figures_appear_near_the_adspreview_citation() -> None:
    """Both ends of the 27-40 headline range are stated, close to the adspreview citation."""
    doc = docstring()
    index = doc.index("adspreview")
    # A window around the citation, so the numbers cannot drift off to describe another
    # source's figures while still technically appearing somewhere in the docstring.
    window = doc[max(0, index - 200) : index + 200]
    assert "27" in window
    assert "40" in window


def test_the_docstring_describes_the_headline_as_a_range() -> None:
    assert "range" in docstring()


def test_default_headline_is_the_top_of_the_range() -> None:
    """``headline=40`` is the loosest end of the cited range, with 27 the Feed-safe option."""
    doc = docstring()
    assert "27-40" in doc
    assert "headline=27" in doc
    assert META_LIMITS.headline == 40


# --------------------------------------------------------------------------------------
# Sourcing discipline and the unchanged defaults
# --------------------------------------------------------------------------------------


def test_the_flat_defaults_are_attributed_to_lookatyouradcopy_only() -> None:
    doc = docstring()
    assert "lookatyouradcopy.com" in doc
    # The 125/40/30 triple is quoted as one string, so it reads as that one source's figures
    # rather than as a figure every cited source endorses.
    assert re.search(r"primary text: 125 characters, headline: 40, description: 30", doc)


def test_the_meta_ads_guide_citation_is_kept() -> None:
    doc = docstring()
    assert "facebook.com/business/ads-guide" in doc
    assert "50-150 characters" in doc


def test_the_length_counting_paragraph_is_unchanged() -> None:
    doc = docstring()
    assert "unicode code points" in doc
    assert "grapheme cluster" in doc


def test_the_defaults_are_still_the_documented_values() -> None:
    """The public defaults this docstring describes did not move."""
    assert META_LIMITS == MetaCopyLimits(
        primary_text=125, headline=40, description=30, max_variants_per_field=5
    )


def test_the_limits_class_docstring_is_not_overstated() -> None:
    """It must not call the defaults hard caps, or a "consensus" the sources do not show.

    "hard caps" may appear only as a denial ("not hard caps"); a bare positive claim is the
    overstatement this guards against, and the earlier revision's "third-party consensus"
    wording overstated sources that actually disagree on the headline figure.
    """
    assert MetaCopyLimits.__doc__ is not None
    class_doc = MetaCopyLimits.__doc__.lower()
    assert "consensus" not in class_doc
    for match in re.finditer("hard cap", class_doc):
        preceding = class_doc[: match.start()].rstrip()
        assert preceding.endswith("not"), (
            f"the class docstring may only deny 'hard cap', but found it asserted: "
            f"...{class_doc[max(0, match.start() - 60) : match.end() + 20]!r}"
        )

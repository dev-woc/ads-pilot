"""LLM refinement seam: valid refinement, garbage fallback, over-cap fallback, no network."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from brief_helpers import FakeBriefLLM

from ads_pilot_engine.brief import (
    DEFAULT_MODEL,
    AnthropicBriefLLM,
    BriefLLM,
    generate_brief,
    select_llm,
)


def test_valid_llm_reply_produces_an_llm_brief(
    minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM
) -> None:
    brief = generate_brief(minimal_raw, llm=valid_llm)
    assert brief.generated_by == "llm"


def test_valid_llm_reply_stays_within_the_cap(
    minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM
) -> None:
    brief = generate_brief(minimal_raw, llm=valid_llm)
    assert brief.budget_split.weekly_total == Decimal("250.00")
    assert brief.budget_split.weekly_total <= brief.budget_split.weekly_cap


def test_valid_llm_reply_keeps_rule_objective_and_bidding(
    minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM
) -> None:
    brief = generate_brief(minimal_raw, llm=valid_llm)
    assert brief.objective.value == "OUTCOME_LEADS"
    assert brief.bidding.value == "LOWEST_COST_WITHOUT_CAP"


def test_valid_llm_audiences_are_used(minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM) -> None:
    brief = generate_brief(minimal_raw, llm=valid_llm)
    assert {ad_set.name for ad_set in brief.budget_split.ad_sets} == {
        "llm-broad-local",
        "llm-interest-narrow",
    }
    assert "parenting" in brief.budget_split.ad_sets[0].audience.interests


def test_llm_reply_weights_are_respected(
    minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM
) -> None:
    brief = generate_brief(minimal_raw, llm=valid_llm)
    budgets = {ad_set.name: ad_set.weekly_budget for ad_set in brief.budget_split.ad_sets}
    assert budgets["llm-broad-local"] == Decimal("150.00")
    assert budgets["llm-interest-narrow"] == Decimal("100.00")


def test_llm_refined_brief_has_reasoning_everywhere(
    minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM
) -> None:
    brief = generate_brief(minimal_raw, llm=valid_llm)
    assert brief.objective.reasoning
    assert brief.budget_split.reasoning
    assert brief.bidding.reasoning
    assert all(ad_set.reasoning for ad_set in brief.budget_split.ad_sets)


def test_llm_refined_brief_does_not_carry_stale_rule_based_warnings(
    minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM
) -> None:
    """The rule-based warnings name rule-based ad sets the LLM just replaced."""
    brief = generate_brief(minimal_raw, llm=valid_llm)
    names = [ad_set.name for ad_set in brief.budget_split.ad_sets]
    assert "retargeting-placeholder" not in names
    assert not any("retargeting-placeholder" in warning for warning in brief.warnings)


def test_llm_brief_warns_when_it_proposes_a_retargeting_ad_set(
    minimal_raw: dict[str, Any],
) -> None:
    reply = (
        '{"ad_sets": [{"name": "retargeting-warm", "weight": 60, "reasoning": "r"}, '
        '{"name": "broad", "weight": 40, "reasoning": "r"}], "reasoning": "r"}'
    )
    brief = generate_brief(minimal_raw, llm=FakeBriefLLM(reply))
    assert brief.generated_by == "llm"
    assert any("placeholder" in warning for warning in brief.warnings)


def test_llm_is_told_the_cap_and_offer(
    minimal_raw: dict[str, Any], valid_llm: FakeBriefLLM
) -> None:
    generate_brief(minimal_raw, llm=valid_llm)
    assert len(valid_llm.calls) == 1
    system, user = valid_llm.calls[0]
    assert "JSON" in system
    assert "Daycare enrollment" in user
    assert "250.00" in user


@pytest.mark.parametrize("raw_reply", ["not json at all {{{", "[]", "null", '{"ad_sets": []}'])
def test_garbage_reply_falls_back_to_rules(raw_reply: str, minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief(minimal_raw, llm=FakeBriefLLM(raw_reply))
    assert brief.generated_by == "rules"
    assert any("fell back" in warning for warning in brief.warnings)


def test_over_cap_llm_proposal_falls_back_to_rules(
    minimal_raw: dict[str, Any], over_cap_llm: FakeBriefLLM
) -> None:
    brief = generate_brief(minimal_raw, llm=over_cap_llm)
    assert brief.generated_by == "rules"
    assert any("fell back" in warning for warning in brief.warnings)
    assert brief.budget_split.weekly_total == Decimal("250.00")


def test_over_cap_fallback_still_produces_a_valid_usable_brief(
    minimal_raw: dict[str, Any], over_cap_llm: FakeBriefLLM
) -> None:
    brief = generate_brief(minimal_raw, llm=over_cap_llm)
    assert brief.objective.value == "OUTCOME_LEADS"
    assert len(brief.budget_split.ad_sets) >= 2


@pytest.mark.parametrize(
    "exc",
    [RuntimeError("transport exploded"), TimeoutError("timed out"), ValueError("bad")],
)
def test_transport_failure_falls_back_to_rules(exc: Exception, minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief(minimal_raw, llm=FakeBriefLLM(exc))
    assert brief.generated_by == "rules"
    assert any("fell back" in warning for warning in brief.warnings)


def test_llm_proposal_with_invalid_audience_falls_back(minimal_raw: dict[str, Any]) -> None:
    reply = (
        '{"ad_sets": [{"name": "bad", "weight": 1, "age_min": 99, "age_max": 12, '
        '"reasoning": "inverted"}], "reasoning": "r"}'
    )
    brief = generate_brief(minimal_raw, llm=FakeBriefLLM(reply))
    assert brief.generated_by == "rules"
    assert any("fell back" in warning for warning in brief.warnings)


def test_llm_proposal_with_zero_weight_falls_back(minimal_raw: dict[str, Any]) -> None:
    reply = '{"ad_sets": [{"name": "bad", "weight": 0, "reasoning": "r"}], "reasoning": "r"}'
    brief = generate_brief(minimal_raw, llm=FakeBriefLLM(reply))
    assert brief.generated_by == "rules"


def test_llm_error_never_raises(minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief(minimal_raw, llm=FakeBriefLLM(ValueError("boom")))
    assert brief.generated_by == "rules"


# --------------------------------------------------------------------------------------
# Provider selection
# --------------------------------------------------------------------------------------


def test_select_llm_returns_none_without_a_key() -> None:
    assert select_llm(env={}) is None


def test_select_llm_returns_none_when_key_is_empty() -> None:
    assert select_llm(env={"ANTHROPIC_API_KEY": ""}) is None


def test_select_llm_builds_a_client_with_a_key_without_touching_the_network() -> None:
    sentinel = object()
    llm = select_llm(env={"ANTHROPIC_API_KEY": "test-key-not-real"}, client=sentinel)
    assert isinstance(llm, AnthropicBriefLLM)
    assert isinstance(llm, BriefLLM)


def test_model_defaults_and_env_override() -> None:
    default = select_llm(env={"ANTHROPIC_API_KEY": "k"}, client=object())
    assert default is not None and default.model == DEFAULT_MODEL
    overridden = select_llm(
        env={"ANTHROPIC_API_KEY": "k", "ADS_PILOT_LLM_MODEL": "claude-opus-5-5"}, client=object()
    )
    assert overridden is not None and overridden.model == "claude-opus-5-5"


def test_default_model_is_the_latest_sonnet() -> None:
    assert DEFAULT_MODEL == "claude-sonnet-5-5"


def test_api_key_is_not_exposed_on_the_instance() -> None:
    llm = AnthropicBriefLLM(api_key="super-secret-value", client=object())
    assert "super-secret-value" not in repr(vars(llm))

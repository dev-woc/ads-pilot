"""Campaign brief generator: structured input -> objective, targeting, budget split, bidding.

Money is always :class:`decimal.Decimal`. Nothing in this package calls a live ads API or
moves budget; output is a draft for a human to review.
"""

from .allocator import MIN_AD_SET_WEEKLY, Proposal, allocate
from .errors import BriefError, BriefInputError, LLMUnavailableError, SplitError
from .generator import NO_LLM_WARNING, generate_brief
from .llm import DEFAULT_MODEL, AnthropicBriefLLM, BriefLLM, select_llm
from .models import (
    AdSet,
    AudienceTargeting,
    BiddingStrategy,
    BudgetSplit,
    CampaignBrief,
    CampaignBriefInput,
    GeoInput,
    Money,
    Objective,
)
from .rules import plan

__all__ = [
    "AdSet",
    "AnthropicBriefLLM",
    "AudienceTargeting",
    "BiddingStrategy",
    "BriefError",
    "BriefInputError",
    "BriefLLM",
    "BudgetSplit",
    "CampaignBrief",
    "CampaignBriefInput",
    "DEFAULT_MODEL",
    "GeoInput",
    "LLMUnavailableError",
    "MIN_AD_SET_WEEKLY",
    "Money",
    "NO_LLM_WARNING",
    "Objective",
    "Proposal",
    "SplitError",
    "allocate",
    "generate_brief",
    "plan",
    "select_llm",
]

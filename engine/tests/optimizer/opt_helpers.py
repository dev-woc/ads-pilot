from decimal import Decimal

from ads_pilot_engine.adapters.models import Campaign
from ads_pilot_engine.optimizer import CampaignTargets, OptimizerConfig


def make_campaign(cid="1", budget=5000, roas="5", cpa="10", status="ACTIVE", spend="0"):
    return Campaign(
        id=cid,
        name=f"c{cid}",
        status=status,
        objective="OUTCOME_SALES",
        daily_budget=budget,
        spend=Decimal(spend),
        roas=None if roas is None else Decimal(roas),
        cpa=None if cpa is None else Decimal(cpa),
    )


def make_config(targets: dict[str, tuple[str, str]], **kw) -> OptimizerConfig:
    return OptimizerConfig(
        account_id="act_test",
        targets={
            k: CampaignTargets(roas_target=Decimal(r), cpa_ceiling=Decimal(c))
            for k, (r, c) in targets.items()
        },
        **kw,
    )

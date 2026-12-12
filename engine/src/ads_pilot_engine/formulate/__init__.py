"""Campaign formulation: one entry point that drafts a brief *and* its ad creative.

``formulate`` runs the campaign-brief generator and then the ad-creative generator over the
brief it produced, returning both as a single
:class:`~ads_pilot_engine.formulate.models.CampaignFormulation`. That object is what the
``Export`` half of ``docs/PRD.md`` v2 section 3 is built on: a human reviews the combined draft
and exports it as JSON or Markdown for manual entry into Ads Manager.

```python
from ads_pilot_engine.formulate import formulate, format_markdown

formulation = formulate({...})           # rule-based brief + template creative
print(format_markdown(formulation))
```

Nothing in this package calls a live ads API, uploads an asset or moves budget, and both
generators degrade to their deterministic paths when no LLM provider is configured.
"""

from .models import CampaignFormulation
from .pipeline import formulate
from .render import format_markdown

__all__ = ["CampaignFormulation", "format_markdown", "formulate"]

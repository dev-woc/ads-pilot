# ads-pilot engine

Python package (scaffold only; no Meta API calls).

```bash
cd engine
pip install -e ".[dev]"
ruff check . && ruff format --check .
pytest
```

## Mock Meta adapter

`ads_pilot_engine.adapters.MockMetaAdapter` serves campaigns from a bundled JSON fixture
(`adapters/fixtures/meta_campaigns.json`). MOCK — fixtures only, no network. Budgets are
integers in currency minor units (cents); this is an assumption, since the Marketing API docs
do not state the unit for `daily_budget`.

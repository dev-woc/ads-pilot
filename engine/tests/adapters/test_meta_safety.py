import json
from pathlib import Path

import pytest

from ads_pilot_engine.adapters import (
    MetaConfigError,
    MockMetaAdapter,
    build_adapter,
)
from ads_pilot_engine.adapters.meta_config import load_meta_config
from ads_pilot_engine.guardrails import load_config

REPO = Path(__file__).resolve().parents[3]
EXAMPLE_TOML = REPO / "engine" / "meta.example.toml"


def test_env_example_has_no_secrets():
    path = REPO / ".env.example"
    assert path.is_file()
    pairs = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        key, _, value = line.partition("=")
        pairs[key] = value
        assert value == "" or (key, value) == ("ADS_PILOT_KILL_SWITCH", "0"), line
    assert pairs.get("META_ACCESS_TOKEN") == ""


def test_example_config_flag_off():
    assert load_meta_config(EXAMPLE_TOML).enabled is False


def test_example_config_builds_mock():
    meta = load_meta_config(EXAMPLE_TOML)
    guard = load_config(EXAMPLE_TOML)
    assert isinstance(build_adapter(meta, guard, {"META_ACCESS_TOKEN": "x"}), MockMetaAdapter)


def test_json_enabled_without_preconditions_rejected(tmp_path):
    cfg = tmp_path / "c.json"
    cfg.write_text(json.dumps({"meta": {"enabled": True}}), encoding="utf-8")
    with pytest.raises(MetaConfigError):
        load_meta_config(cfg)

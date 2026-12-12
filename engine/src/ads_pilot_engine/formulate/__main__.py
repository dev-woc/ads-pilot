"""``python -m ads_pilot_engine.formulate --input brief.json [options]``.

One command from a structured input to the combined draft: the campaign brief plus its ad
creative, exported as JSON (default) or Markdown, to stdout or to ``--output``.

Exit codes: ``0`` success, ``2`` any invalid input *or* any generation failure the generators
report (one-line ``error: ...`` on stderr, no traceback). ``--no-llm`` forces the fully
deterministic rule-based brief and template-based creative.

Nothing here calls a live ads API or moves budget; the export is a draft for manual entry.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from decimal import Decimal
from pathlib import Path

from pydantic import ValidationError

from ..brief.__main__ import _select_provider
from ..brief.errors import BriefError
from ..creative.errors import CreativeError
from .models import CampaignFormulation
from .pipeline import formulate
from .render import format_markdown

__all__ = ["build_parser", "main"]

EXIT_OK = 0
EXIT_INPUT_ERROR = 2

#: Substring that marks a generator's "no provider key was set" warning. Only meaningful when
#: ``_select_provider`` says a key *was* set, in which case those warnings are simply wrong.
_NO_KEY_MARKER = "needs-jordan"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m ads_pilot_engine.formulate",
        description="Draft a campaign brief and its ad creative from a JSON input file.",
    )
    parser.add_argument("--input", type=Path, required=True, help="formulation input (.json)")
    parser.add_argument(
        "--format",
        choices=("json", "markdown"),
        default="json",
        help="output format (default: json)",
    )
    parser.add_argument(
        "--no-llm",
        action="store_true",
        help="force the deterministic rule-based brief and template-based creative",
    )
    parser.add_argument(
        "--variants",
        type=int,
        default=3,
        help="distinct copy variants to aim for per field (default: 3)",
    )
    parser.add_argument(
        "--policy",
        choices=("truncate", "reject"),
        default="truncate",
        help="what to do with copy over its recommended length (default: truncate)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="write the export here instead of stdout",
    )
    return parser


def _load_input(path: Path) -> dict[str, object]:
    # parse_float=Decimal keeps money exact instead of binary-floating it.
    data = json.loads(path.read_text(encoding="utf-8"), parse_float=Decimal)
    if not isinstance(data, dict):
        raise BriefError(f"input file {path} must contain a JSON object")
    return data


def _with_provider_note(formulation: CampaignFormulation, note: str) -> CampaignFormulation:
    """Replace the "no key set" warnings with ``note`` when a key *was* set.

    Mirrors the brief CLI: a key was found, so both generators' no-key warnings would be
    inaccurate. They are dropped together and the single accurate reason is appended.
    """
    warnings = [w for w in formulation.warnings if _NO_KEY_MARKER not in w]
    return formulation.model_copy(update={"warnings": [*warnings, note]})


def _render(formulation: CampaignFormulation, output_format: str) -> str:
    if output_format == "markdown":
        return format_markdown(formulation)
    return formulation.model_dump_json(indent=2)


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(list(sys.argv[1:] if argv is None else argv))
    try:
        raw = _load_input(args.input)
        llm, note = _select_provider(args.no_llm)
        formulation = formulate(
            raw,
            llm=llm,
            variants=args.variants,
            policy=args.policy,
        )
        if note:
            formulation = _with_provider_note(formulation, note)
        text = _render(formulation, args.format)
        if args.output is not None:
            # Written with the same trailing newline ``print`` gives stdout, so a redirection
            # to a file and ``--output`` produce byte-identical exports.
            args.output.write_text(text + "\n", encoding="utf-8")
        else:
            print(text)
    except (BriefError, CreativeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_INPUT_ERROR
    except ValidationError as exc:  # belt and braces: never leak a traceback
        print(f"error: invalid formulation input: {exc}", file=sys.stderr)
        return EXIT_INPUT_ERROR
    except OSError as exc:
        print(f"error: cannot read or write file: {exc}", file=sys.stderr)
        return EXIT_INPUT_ERROR
    except ValueError as exc:
        # json.JSONDecodeError is a ValueError subclass; report it as a one-liner.
        print(f"error: cannot parse input file: {exc}", file=sys.stderr)
        return EXIT_INPUT_ERROR
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())

// The `lib/formulation/derive` compatibility shim: normalizeMoney and editCopyText, plus the
// re-exports it forwards from lib/formulation/export.ts.

import { describe, expect, it } from "vitest";

import { editCopyText, normalizeMoney } from "../lib/formulation/derive";
import type { CopyVariant } from "../lib/formulation/types";

describe("normalizeMoney", () => {
  it("pads to 2 decimal places", () => {
    expect(normalizeMoney("250")).toBe("250.00");
    expect(normalizeMoney("249.5")).toBe("249.50");
    expect(normalizeMoney("0.07")).toBe("0.07");
    expect(normalizeMoney("  250  ")).toBe("250.00");
    expect(normalizeMoney("1000000")).toBe("1000000.00");
  });

  it("rejects malformed, zero and negative values", () => {
    for (const bad of ["", "abc", "1.005", "-1", "0", "0.00", "250.", ".5", "1e3", "1,000"]) {
      expect(normalizeMoney(bad), bad).toBeNull();
    }
  });
});

describe("editCopyText", () => {
  it("replaces the text and clears the truncation record", () => {
    const variant: CopyVariant = {
      field: "headline",
      text: "A truncated headline…",
      truncated: true,
      original_length: 86,
    };
    const edited = editCopyText(variant, "My own headline");
    expect(edited.text).toBe("My own headline");
    expect(edited.truncated).toBe(false);
    expect(edited.original_length).toBe("My own headline".length);
    // The field is preserved so the variant stays attached to its list.
    expect(edited.field).toBe("headline");
  });

  it("counts length in code points, matching Python's len()", () => {
    const variant: CopyVariant = { field: "headline", text: "x", truncated: false, original_length: 1 };
    // A single astral character is 2 UTF-16 units but 1 code point.
    const edited = editCopyText(variant, "\u{1F600}");
    expect(edited.original_length).toBe(1);
  });

  it("does not mutate the input", () => {
    const variant: CopyVariant = { field: "headline", text: "before", truncated: true, original_length: 9 };
    editCopyText(variant, "after");
    expect(variant.text).toBe("before");
    expect(variant.truncated).toBe(true);
  });
});

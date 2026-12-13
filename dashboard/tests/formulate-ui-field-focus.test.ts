import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { FieldErrors } from "@/lib/formulation/types";
import {
  FIELD_LABELS,
  FORM_FIELD_ORDER,
  clearFieldError,
  fieldDomId,
  firstInvalidField,
  invalidFieldsInOrder,
} from "@/lib/formulate-ui/field-focus";

describe("FORM_FIELD_ORDER / FIELD_LABELS", () => {
  it("has 12 unique keys, each with a non-empty label", () => {
    expect(FORM_FIELD_ORDER).toHaveLength(12);
    expect(new Set(FORM_FIELD_ORDER).size).toBe(12);
    for (const key of FORM_FIELD_ORDER) {
      expect(FIELD_LABELS[key]?.trim()).toBeTruthy();
    }
    expect(Object.keys(FIELD_LABELS).sort()).toEqual([...FORM_FIELD_ORDER].sort());
  });

  it("matches the id order in formulation-form.tsx (useLlm excluded)", () => {
    const source = readFileSync(resolve(__dirname, "../app/formulate/formulation-form.tsx"), "utf8");
    const keys = FORM_FIELD_ORDER.filter((k) => k !== "useLlm");
    const positions = keys.map((k) => source.indexOf(`id="${k}"`));
    for (const [i, pos] of positions.entries()) {
      expect(pos, `id="${keys[i]}" not found`).toBeGreaterThanOrEqual(0);
    }
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });
});

describe("fieldDomId", () => {
  it("is the key itself", () => {
    expect(fieldDomId("weeklyBudget")).toBe("weeklyBudget");
  });
});

describe("firstInvalidField", () => {
  it("follows DOM order regardless of insertion order", () => {
    expect(firstInvalidField({ geoRadius: "x", weeklyBudget: "y", productOffer: "z" })).toBe(
      "productOffer",
    );
    expect(firstInvalidField({ geoLat: "a", variants: "b" })).toBe("variants");
  });

  it("returns null when there are no non-blank messages", () => {
    expect(firstInvalidField({})).toBeNull();
    expect(firstInvalidField({ productOffer: "", geoLat: "   ", weeklyBudget: undefined })).toBeNull();
  });

  it("skips blank messages to find the first real one", () => {
    expect(firstInvalidField({ productOffer: " ", geoRadius: "too far" })).toBe("geoRadius");
  });
});

describe("invalidFieldsInOrder", () => {
  it("returns every flagged key in DOM order", () => {
    const all = Object.fromEntries(
      [...FORM_FIELD_ORDER].reverse().map((k) => [k, `bad ${k}`]),
    ) as FieldErrors;
    expect(invalidFieldsInOrder(all)).toEqual([...FORM_FIELD_ORDER]);
  });

  it("skips empty / whitespace / undefined messages and stray keys", () => {
    const errors = {
      useLlm: "x",
      geoLon: "",
      variants: "\t\n",
      goal: undefined,
      weeklyBudget: "bad",
      adminSecret: "stray",
    } as FieldErrors;
    expect(invalidFieldsInOrder(errors)).toEqual(["weeklyBudget", "useLlm"]);
  });
});

describe("clearFieldError", () => {
  it("returns the same reference when the key is absent", () => {
    const errors: FieldErrors = { weeklyBudget: "bad" };
    expect(clearFieldError(errors, "productOffer")).toBe(errors);
  });

  it("returns a new object without the key and leaves the input untouched", () => {
    const errors: FieldErrors = { weeklyBudget: "bad", geoLat: "bad lat" };
    const snapshot = { ...errors };
    const next = clearFieldError(errors, "weeklyBudget");
    expect(next).not.toBe(errors);
    expect(next).toEqual({ geoLat: "bad lat" });
    expect("weeklyBudget" in next).toBe(false);
    expect(errors).toEqual(snapshot);
  });

  it("removes a key present with an undefined value", () => {
    const errors: FieldErrors = { goal: undefined };
    const next = clearFieldError(errors, "goal");
    expect(next).not.toBe(errors);
    expect("goal" in next).toBe(false);
  });
});

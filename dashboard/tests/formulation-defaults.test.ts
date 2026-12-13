// The /formulate defaults: LLM drafting must be opt-in, because it may spend paid Anthropic credit.

import { describe, expect, it } from "vitest";

import { DAYCARE_HUB_DEFAULTS } from "../lib/formulation/defaults";

describe("DAYCARE_HUB_DEFAULTS", () => {
  it("leaves the LLM off by default", () => {
    expect(DAYCARE_HUB_DEFAULTS.useLlm).toBe(false);
  });
});

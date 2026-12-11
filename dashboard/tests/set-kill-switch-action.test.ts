import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { getSql } from "@/lib/db";
import { setKillSwitch } from "../app/actions";

// `next/cache` needs a request scope that does not exist under Vitest, and the
// real `getSql` would open a Neon client; both are stubbed so the test exercises
// the real guard (lib/admin-auth.ts -> lib/kill-switch.ts) through the real action.
// The action itself is NOT stubbed: "use server" is an inert string literal here.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ getSql: vi.fn() }));

const SECRET = "s3cret-value";
const WRONG_SECRET = "wrong-secret!";

type GetSqlReturn = ReturnType<typeof getSql>;

/** A tagged-template spy standing in for the Neon client, recording every call. */
function fakeSql() {
  const calls: unknown[][] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push([strings.join("?"), ...values]);
    return Promise.resolve([]);
  };
  return { sql: sql as unknown as NonNullable<GetSqlReturn>, calls };
}

const originalSecret = process.env.DASHBOARD_ADMIN_SECRET;
const originalDatabaseUrl = process.env.DATABASE_URL;

beforeEach(() => {
  vi.clearAllMocks();
});

// vitest isolates files, not cases: put process.env back so cases cannot leak.
afterEach(() => {
  if (originalSecret === undefined) delete process.env.DASHBOARD_ADMIN_SECRET;
  else process.env.DASHBOARD_ADMIN_SECRET = originalSecret;
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

describe("setKillSwitch server action", () => {
  it("rejects an unauthorized caller without running SQL or revalidating", async () => {
    process.env.DASHBOARD_ADMIN_SECRET = SECRET;
    for (const secret of [null, "", WRONG_SECRET, "short"]) {
      const { sql, calls } = fakeSql();
      vi.mocked(getSql).mockReturnValue(sql);
      const formData = new FormData();
      if (secret !== null) formData.set("adminSecret", secret);

      const state = await setKillSwitch(false, {}, formData);

      expect(state).toEqual({ error: "Not authorized" });
      expect(calls).toHaveLength(0);
    }
    expect(vi.mocked(revalidatePath)).not.toHaveBeenCalled();
  });

  it("reports unauthorized, not a config error, when nothing is configured", async () => {
    delete process.env.DASHBOARD_ADMIN_SECRET;
    delete process.env.DATABASE_URL;
    vi.mocked(getSql).mockReturnValue(null);

    const formData = new FormData();
    formData.set("adminSecret", SECRET);

    const state = await setKillSwitch(false, {}, formData);

    expect(state).toEqual({ error: "Not authorized" });
    expect(state.error).not.toBe("Database not configured");
    expect(vi.mocked(revalidatePath)).not.toHaveBeenCalled();
  });

  it("writes once and revalidates for the correct secret", async () => {
    process.env.DASHBOARD_ADMIN_SECRET = SECRET;
    const { sql, calls } = fakeSql();
    vi.mocked(getSql).mockReturnValue(sql);
    const formData = new FormData();
    formData.set("adminSecret", SECRET);

    const state = await setKillSwitch(true, {}, formData);

    expect(state).toEqual({});
    expect(calls).toHaveLength(1);
    expect(String(calls[0][0])).toContain("UPDATE kill_switch");
    expect(JSON.stringify(calls[0])).not.toContain(SECRET);
    expect(vi.mocked(revalidatePath)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(revalidatePath)).toHaveBeenCalledWith("/");
  });
});

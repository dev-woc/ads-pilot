// Server-only bridge from the dashboard to the Python formulation engine.
//
// The engine stays in Python (PRD section 7), so the dashboard does not re-implement
// generation. Instead this module writes the validated input to a temp file and runs the
// existing CLI:
//
//   python3 -m ads_pilot_engine.formulate --input <file> --format json --variants N [--no-llm]
//
// Exit 0 puts the JSON on stdout; exit 2 is a one-line `error: ...` on stderr. Nothing here
// shells out (no `shell: true`, no string interpolation) and the child gets a minimal
// environment, so a bug here cannot leak DATABASE_URL or the admin secret to the engine and
// cannot be turned into command injection.
//
// Only import this from server code: it pulls in node:child_process, node:fs/promises,
// node:os and node:path.

import { execFile as nodeExecFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { CampaignBriefInput, CampaignFormulation, FormulateResult } from "./types";

/**
 * The injectable execFile signature.
 *
 * Typed loosely (rather than as the overloaded `node:child_process` type) so a test double with
 * the plain callback signature is assignable, and so the two real overloads do not force a cast
 * at every call site.
 */
export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: { env: Record<string, string>; timeout: number; maxBuffer: number },
  callback: (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void,
) => unknown;

export type EngineDeps = {
  execFile?: ExecFileLike;
  env?: Record<string, string | undefined>;
};

/** 90s: the rule/template path is fast, but an LLM run makes several provider round-trips. */
const TIMEOUT_MS = 90_000;

/** 5 MB: the daycare draft is ~32 KB, so this is ~150x headroom before exec truncates. */
const MAX_BUFFER = 5 * 1024 * 1024;

/** Cap on the engine's stderr message carried back to the UI. */
const MAX_ERROR_CHARS = 500;

const NOT_AVAILABLE =
  "Engine not available: the Python engine must be installed on the server running the " +
  "dashboard (set ENGINE_PYTHON / ENGINE_SRC)";
const TIMED_OUT = "Engine timed out";
const BAD_RESPONSE = "Engine returned an unexpected response";

/**
 * Promise wrapper around callback-style `execFile`.
 *
 * Written out rather than using `promisify(execFile)` directly: Node's real `execFile` carries a
 * `util.promisify.custom` implementation, but an injected test double does not, and plain
 * promisify would then resolve with stdout alone and silently drop stderr - the very channel the
 * exit-2 message travels on. This keeps the real function and a fake interchangeable.
 */
function runExecFile(
  execFile: ExecFileLike,
  file: string,
  args: string[],
  options: { env: Record<string, string>; timeout: number; maxBuffer: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (err, stdout, stderr) => {
      if (err) {
        // Attach the captured streams so the catch block can read the engine's own message.
        (err as { stdout?: string; stderr?: string }).stdout = String(stdout ?? "");
        (err as { stderr?: string }).stderr = String(stderr ?? "");
        reject(err);
        return;
      }
      resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

/**
 * Build the child's environment: PATH/HOME/LANG/PYTHONPATH, plus ANTHROPIC_API_KEY only when an
 * LLM run was asked for and the key is set.
 *
 * Deliberately constructed from scratch rather than by filtering `process.env`: a denylist would
 * leak any secret added later (and would need DATABASE_URL / DASHBOARD_ADMIN_SECRET named
 * explicitly). An allowlist cannot leak what it never copies.
 */
function childEnv(
  env: Record<string, string | undefined>,
  useLlm: boolean,
): Record<string, string> {
  const child: Record<string, string> = {};

  for (const key of ["PATH", "HOME", "LANG"] as const) {
    const value = env[key];
    if (value) child[key] = value;
  }

  // Lets the engine import without a `pip install -e`: `python -m` puts PYTHONPATH on sys.path.
  child.PYTHONPATH = env.ENGINE_SRC || path.resolve(process.cwd(), "..", "engine", "src");

  // The engine reads ANTHROPIC_API_KEY (`brief/llm.py`). Passed only on an LLM run so the
  // deterministic `--no-llm` path cannot spend credit even if the key is present.
  if (useLlm && env.ANTHROPIC_API_KEY) {
    child.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY;
  }

  return child;
}

/** `err.code === "ENOENT"` (or a bare spawn failure) means the interpreter itself is missing. */
function isMissingBinary(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  return code === "ENOENT" || code === "EACCES";
}

/** `execFile`'s timeout kill surfaces as an ETIMEDOUT (or `killed` with SIGTERM). */
function isTimeout(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; killed?: unknown; signal?: unknown };
  return e.code === "ETIMEDOUT" || (e.killed === true && e.signal === "SIGTERM");
}

/**
 * The engine's exit-2 message is one stderr line starting `error: `. Take that line, strip the
 * prefix and cap the length so a wall of pydantic detail cannot fill the page.
 */
function engineErrorMessage(stderr: string): string {
  const line = stderr
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("error:"));
  if (!line) return BAD_RESPONSE;
  return line.slice("error:".length).trim().slice(0, MAX_ERROR_CHARS);
}

/**
 * Light structural check: enough to be sure this is a formulation before the UI dereferences it.
 * A full re-validation would duplicate the engine's pydantic models, which are the real check.
 */
function isFormulation(value: unknown): value is CampaignFormulation {
  if (typeof value !== "object" || value === null) return false;
  const v = value as {
    brief?: { budget_split?: { ad_sets?: unknown } };
    creative?: { ad_sets?: unknown };
    warnings?: unknown;
  };
  return (
    Array.isArray(v.brief?.budget_split?.ad_sets) &&
    Array.isArray(v.creative?.ad_sets) &&
    Array.isArray(v.warnings)
  );
}

/**
 * Run the Python formulation engine and return the parsed draft.
 *
 * `deps.execFile` and `deps.env` are injectable so tests can drive every outcome (success, exit
 * 2, missing interpreter, timeout, garbage stdout) without spawning Python.
 */
export async function runFormulateEngine(
  input: CampaignBriefInput,
  opts: { useLlm: boolean; variants: number },
  deps: EngineDeps = {},
): Promise<FormulateResult> {
  // `nodeExecFile` is overloaded; the cast narrows it to the single callback signature this
  // module uses. It is the only place the real function meets the injectable type.
  const execFile: ExecFileLike = deps.execFile ?? (nodeExecFile as unknown as ExecFileLike);
  const env = deps.env ?? process.env;
  const python = env.ENGINE_PYTHON || "python3";

  // A fresh directory per run: concurrent generations cannot collide, and removal can never
  // delete an unrelated file. `mkdtemp` gives it 0700 permissions.
  const dir = await mkdtemp(path.join(tmpdir(), "ads-pilot-formulate-"));
  const inputPath = path.join(dir, "input.json");

  try {
    await writeFile(inputPath, JSON.stringify(input), "utf8");

    const args = [
      "-m",
      "ads_pilot_engine.formulate",
      "--input",
      inputPath,
      "--format",
      "json",
      "--variants",
      String(opts.variants),
      ...(opts.useLlm ? [] : ["--no-llm"]),
    ];

    let stdout: string;
    try {
      const result = await runExecFile(execFile, python, args, {
        env: childEnv(env, opts.useLlm),
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_BUFFER,
      });
      stdout = result.stdout;
    } catch (err) {
      // execFile rejects on any non-zero exit, so the exit-2 branch lives here too.
      const e = err as {
        code?: unknown;
        stdout?: string;
        stderr?: string;
        killed?: unknown;
        signal?: unknown;
      };
      if (isMissingBinary(err)) return { ok: false, error: NOT_AVAILABLE };
      if (isTimeout(err)) return { ok: false, error: TIMED_OUT };
      if (e.code === 2 || e.code === "2") {
        return { ok: false, error: engineErrorMessage(typeof e.stderr === "string" ? e.stderr : "") };
      }
      if (typeof e.stderr === "string" && e.stderr.trim()) {
        return { ok: false, error: engineErrorMessage(e.stderr) };
      }
      // Nothing usable on stderr (crash, signal, exec failure): never surface a stack trace.
      return { ok: false, error: BAD_RESPONSE };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      return { ok: false, error: BAD_RESPONSE };
    }

    if (!isFormulation(parsed)) return { ok: false, error: BAD_RESPONSE };
    return { ok: true, formulation: parsed };
  } finally {
    // Always clean up, including on the error paths above, so repeated runs cannot fill /tmp.
    await rm(dir, { recursive: true, force: true });
  }
}

// Server-only, up-front check: can this server run the Python formulation engine? (WAY-164)
//
// On Vercel the /formulate page used to render a usable form, but every draft failed with
// "Engine not available..." because the Node runtime has no Python engine. This lets the page
// know before the user fills anything in, so it can show a notice and disable "Draft campaign".
//
// It is a cheap UI hint only. It does not spawn Python. `engine.ts` remains the authority: if
// this says "available" but the interpreter is missing, the action still reports NOT_AVAILABLE.
// The resolution below mirrors engine.ts (ENGINE_PYTHON, then the ENGINE_SRC default used for
// the child's PYTHONPATH) without modifying it.
//
// Only import this from server code: it pulls in node:fs and node:path. Never import it from a
// "use client" file.

import { existsSync } from "node:fs";
import path from "node:path";

/** Same default as engine.ts `childEnv`: `ENGINE_SRC`, else `<cwd>/../engine/src`. */
function engineSrcDir(env: Record<string, string | undefined>, cwd: string): string {
  return env.ENGINE_SRC || path.resolve(cwd, "..", "engine", "src");
}

/**
 * True when drafting is expected to work on this server.
 *
 * - `ENGINE_PYTHON` set (non-empty): the operator configured an interpreter, so trust it.
 * - Else `VERCEL` set: Vercel's Node runtime has no Python, so false.
 * - Else: true iff the engine source directory exists. A throwing `exists` gives false.
 */
export function isEngineAvailable(
  env: Record<string, string | undefined> = process.env,
  exists: (p: string) => boolean = existsSync,
  cwd: string = process.cwd(),
): boolean {
  if (env.ENGINE_PYTHON) return true;
  if (env.VERCEL) return false;
  try {
    // A runtime probe, not a file the bundle needs: without the ignore comment Turbopack treats
    // the dynamic path as filesystem access and traces the whole project into the server output.
    return exists(/*turbopackIgnore: true*/ engineSrcDir(env, cwd));
  } catch {
    return false;
  }
}

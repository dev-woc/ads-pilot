"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { exportFilename, toJson, toMarkdown } from "@/lib/formulation/export";
import type { CampaignFormulation } from "@/lib/formulation/types";
import type { ReviewIssue } from "@/lib/formulation/validate";

type ExportFormat = "markdown" | "json";

const MIME: Record<ExportFormat, string> = {
  markdown: "text/markdown",
  json: "application/json",
};

const EXTENSION: Record<ExportFormat, "md" | "json"> = {
  markdown: "md",
  json: "json",
};

/**
 * Copy/download controls for the finished draft.
 *
 * Two things this panel deliberately does not do: it never publishes, and it never calls an ads
 * API. The only network call in this feature is the server action that generates the draft; the
 * export is a file the user pastes into Ads Manager by hand.
 *
 * Clipboard access is secure-context only, so on a plain-HTTP host `navigator.clipboard` is
 * absent entirely and the promise can also reject with `NotAllowedError`. Both cases fall back
 * to a read-only textarea the user can select and copy by hand.
 */
export function ExportPanel({
  draft,
  issues,
}: {
  draft: CampaignFormulation;
  issues: ReviewIssue[];
}) {
  const [status, setStatus] = useState("");
  const [fallback, setFallback] = useState<{ label: string; text: string } | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const errors = issues.filter((issue) => issue.severity === "error");
  const blocked = errors.length > 0;

  const markdown = toMarkdown(draft);
  const json = toJson(draft);

  const textFor = useCallback(
    (format: ExportFormat) => (format === "markdown" ? markdown : json),
    [markdown, json],
  );

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  function flash(message: string) {
    setStatus(message);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setStatus(""), 2500);
  }

  async function copy(format: ExportFormat) {
    const text = textFor(format);
    const label = format === "markdown" ? "Markdown" : "JSON";
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(text);
      setFallback(null);
      flash(`Copied ${label}`);
    } catch {
      // Secure-context rule or a NotAllowedError rejection: hand the text over for manual copy.
      setFallback({ label, text });
      flash("Clipboard unavailable — select and copy manually");
      queueMicrotask(() => fallbackRef.current?.select());
    }
  }

  function download(format: ExportFormat) {
    const text = textFor(format);
    const filename = exportFilename(draft, EXTENSION[format]);
    const blob = new Blob([text], { type: MIME[format] });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    flash(`Downloaded ${filename}`);
  }

  return (
    <div className="panel export-panel">
      <h3>Export</h3>
      <p className="muted">
        A draft for manual entry into Ads Manager. Copy it or download it — nothing here is
        published.
      </p>

      {blocked ? (
        <p className="issue issue-error" role="alert">
          Fix the {errors.length} error{errors.length === 1 ? "" : "s"} listed above before
          exporting.
        </p>
      ) : null}

      <div className="export-actions">
        <button
          type="button"
          className="button button-primary"
          disabled={blocked}
          onClick={() => void copy("markdown")}
        >
          Copy Markdown
        </button>
        <button
          type="button"
          className="button"
          disabled={blocked}
          onClick={() => void copy("json")}
        >
          Copy JSON
        </button>
        <button
          type="button"
          className="button"
          disabled={blocked}
          onClick={() => download("markdown")}
        >
          Download .md
        </button>
        <button
          type="button"
          className="button"
          disabled={blocked}
          onClick={() => download("json")}
        >
          Download .json
        </button>
      </div>

      <p className="export-status" aria-live="polite">
        {status}
      </p>

      {fallback ? (
        <div className="clipboard-fallback">
          <p className="muted">
            Clipboard unavailable — select and copy manually ({fallback.label}).
          </p>
          <textarea
            ref={fallbackRef}
            className="fallback-textarea"
            readOnly
            rows={10}
            value={fallback.text}
            aria-label={`${fallback.label} export text`}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
      ) : null}

      <div className="export-preview">
        <button
          type="button"
          className="button button-quiet"
          aria-expanded={showPreview}
          onClick={() => setShowPreview((open) => !open)}
        >
          {showPreview ? "Hide Markdown preview" : "Show Markdown preview"}
        </button>
        {showPreview ? <pre className="markdown-preview">{markdown}</pre> : null}
      </div>

      <p className="export-footer muted">
        This is a draft for manual entry into Ads Manager. Nothing was published and no ad
        account was touched.
      </p>
    </div>
  );
}

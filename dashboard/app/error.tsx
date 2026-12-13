"use client";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main>
      <h1>Something went wrong</h1>
      <div className="notice" role="alert">
        <p>{error.message}</p>
        <p className="muted">{error.digest ? `Error ID: ${error.digest}` : ""}</p>
      </div>
      <p>
        <button className="button" onClick={() => reset()}>
          Try again
        </button>
      </p>
    </main>
  );
}
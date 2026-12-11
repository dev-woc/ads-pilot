"use client";

import { type FormEvent, useActionState } from "react";
import { useFormStatus } from "react-dom";
import { type KillSwitchState, setKillSwitch } from "./actions";

function SwitchButton({ engaged }: { engaged: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      role="switch"
      aria-checked={engaged}
      disabled={pending}
      className={engaged ? "switch switch-on" : "switch switch-off"}
    >
      {pending ? "Working…" : engaged ? "Disengage kill switch" : "Engage kill switch"}
    </button>
  );
}

export function KillSwitchToggle({ engaged }: { engaged: boolean }) {
  const next = !engaged;
  const [state, formAction] = useActionState(
    setKillSwitch.bind(null, next),
    {} as KillSwitchState,
  );

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    if (next && !window.confirm("Engage the kill switch? All automated changes will be blocked.")) {
      e.preventDefault();
    }
  }

  return (
    <form action={formAction} onSubmit={onSubmit}>
      <div>
        <label htmlFor="kill-switch-admin-secret">Admin secret</label>{" "}
        <input
          id="kill-switch-admin-secret"
          type="password"
          name="adminSecret"
          autoComplete="current-password"
          required
        />
      </div>
      <SwitchButton engaged={engaged} />
      {state.error ? (
        <p role="alert" className="muted">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

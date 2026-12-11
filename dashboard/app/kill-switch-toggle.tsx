"use client";

import type { FormEvent } from "react";
import { useFormStatus } from "react-dom";
import { setKillSwitch } from "./actions";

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

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    if (next && !window.confirm("Engage the kill switch? All automated changes will be blocked.")) {
      e.preventDefault();
    }
  }

  return (
    <form action={setKillSwitch.bind(null, next)} onSubmit={onSubmit}>
      <SwitchButton engaged={engaged} />
    </form>
  );
}

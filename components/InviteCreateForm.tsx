"use client";

/**
 * Create an invite code.
 *
 * The code comes back only in the action's return value and is held in this
 * component's state: never in the URL, a cookie or storage. Navigating away
 * loses it, which is why the page says it is shown once.
 */
import { useActionState, useState } from "react";
import { createInviteAction, type CreateInviteState } from "@/app/admin/actions";
import { DATE_TIME_FORMAT } from "@/lib/time";

const IDLE: CreateInviteState = { status: "idle" };

export default function InviteCreateForm() {
  const [state, action, isPending] = useActionState(createInviteAction, IDLE);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className="invite-form">
      <form className="invite-form__fields" action={action}>
        <div className="field">
          <label htmlFor="invite-max-uses">Max uses</label>
          <input
            id="invite-max-uses"
            name="maxUses"
            type="number"
            inputMode="numeric"
            min={1}
            max={50}
            step={1}
            defaultValue={1}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="invite-days">Expires in days</label>
          <input
            id="invite-days"
            name="expiresInDays"
            type="number"
            inputMode="numeric"
            min={1}
            max={30}
            step={1}
            defaultValue={7}
            required
          />
        </div>
        <div className="field field--wide invite-form__label">
          <label htmlFor="invite-label">Label (optional)</label>
          <input
            id="invite-label"
            name="label"
            type="text"
            maxLength={60}
            autoComplete="off"
            aria-describedby="invite-label-hint"
          />
          <span id="invite-label-hint" className="field__hint">
            Only you see this. Don&apos;t put anything private here.
          </span>
        </div>
        <button type="submit" className="button" disabled={isPending}>
          {isPending ? "Creating..." : "Create invite"}
        </button>
      </form>

      {state.status === "error" ? (
        <p className="alert" role="alert">
          {state.message}
        </p>
      ) : null}

      {state.status === "created" ? (
        <div className="invite-code notice notice--success" role="status">
          <p className="invite-code__title">
            <strong>This code is shown once. Copy it now.</strong>
          </p>
          <div className="invite-code__row">
            <code className="invite-code__value">{state.code}</code>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void copyCode(state.code)}
            >
              {copy === "copied" ? "Copied" : "Copy code"}
            </button>
          </div>
          {copy === "failed" ? (
            <p className="muted">Could not copy; select the code and copy it by hand.</p>
          ) : null}
          <p className="muted">
            {state.maxUses} {state.maxUses === 1 ? "use" : "uses"} at most. Expires{" "}
            {DATE_TIME_FORMAT.format(new Date(state.expiresAt))}.
            {state.label ? ` Label: ${state.label}.` : ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}

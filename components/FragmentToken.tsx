"use client";

/**
 * Reads a one-time token from the address fragment (#t=...), so it never
 * reaches a server log or a Referer header, and removes it from the address
 * bar straight away with history.replaceState.
 *
 * It renders the hidden `token` input and the submit button together, because
 * the button has to be disabled when there is no token. The DOM is updated
 * through refs in one effect: the token goes nowhere else - no state, no
 * storage of any kind. Without JavaScript the button stays disabled and the
 * note explains that the link is needed.
 */
import { useEffect, useRef } from "react";

export default function FragmentToken({ submitLabel }: { submitLabel: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("t");
    if (!token) return;
    if (inputRef.current) inputRef.current.value = token;
    if (buttonRef.current) buttonRef.current.disabled = false;
    if (noteRef.current) noteRef.current.hidden = true;
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
  }, []);

  return (
    <>
      <input ref={inputRef} type="hidden" name="token" defaultValue="" />
      <p ref={noteRef} className="field__hint" role="status">
        Open this page from the link in your email.
      </p>
      <button
        ref={buttonRef}
        type="submit"
        className="button button--large button--block"
        disabled
      >
        {submitLabel}
      </button>
    </>
  );
}

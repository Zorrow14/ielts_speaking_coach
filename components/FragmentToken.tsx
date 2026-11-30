"use client";

/**
 * Reads a one-time token from the address fragment (#t=...), so it never
 * reaches a server log or a Referer header, and removes it from the address
 * bar straight away with history.replaceState.
 *
 * It renders the hidden `token` input and the submit button together, because
 * the button has to be disabled when there is no token. The token is kept in
 * a ref - memory only, no state, no storage of any kind - and is never in the
 * server-rendered HTML. After a failed submit the server redirects to the same
 * route with ?error= and no fragment; Next keeps this component mounted and
 * React may re-render the form, so the effect below has no dependency array
 * and re-applies the remembered token to the input and the button on every
 * commit. A genuine remount (full reload) has no token, and the note shows.
 */
import { useEffect, useRef } from "react";

export default function FragmentToken({ submitLabel }: { submitLabel: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);

  const tokenRef = useRef<string | null>(null);

  // No dependency array on purpose: runs after every commit.
  useEffect(() => {
    if (tokenRef.current === null) {
      const found = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("t");
      if (found) {
        tokenRef.current = found;
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search,
        );
      }
    }
    const token = tokenRef.current;
    if (inputRef.current) inputRef.current.value = token ?? "";
    if (buttonRef.current) buttonRef.current.disabled = token === null;
    if (noteRef.current) noteRef.current.hidden = token !== null;
  });

  // React resets a form after its action settles, which would blank the hidden
  // input without any re-render. Put the token back when that happens.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const restore = () => {
      // The reset event fires before values are reset, so wait a tick.
      queueMicrotask(() => {
        if (inputRef.current) inputRef.current.value = tokenRef.current ?? "";
      });
    };
    form.addEventListener("reset", restore);
    return () => form.removeEventListener("reset", restore);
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

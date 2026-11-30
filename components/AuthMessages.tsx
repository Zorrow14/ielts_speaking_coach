/**
 * The error and notice banner for the auth pages.
 *
 * Server component, so the pages work with scripts off. It renders ONLY what
 * messageFor() returns for a known code - never the raw query value - so a
 * crafted link cannot put its own words on the page.
 */
import { messageFor } from "@/lib/auth/page-state";

type Param = string | string[] | undefined;

const first = (value: Param) => (Array.isArray(value) ? value[0] : value);

export default function AuthMessages({
  error,
  notice,
}: {
  error?: Param;
  notice?: Param;
}) {
  const errorText = messageFor("error", first(error));
  const noticeText = messageFor("notice", first(notice));
  if (!errorText && !noticeText) return null;

  return (
    <div className="auth-messages">
      {errorText ? (
        <p className="alert" role="alert">
          {errorText}
        </p>
      ) : null}
      {noticeText ? (
        <p className="notice notice--success" role="status">
          {noticeText}
        </p>
      ) : null}
    </div>
  );
}

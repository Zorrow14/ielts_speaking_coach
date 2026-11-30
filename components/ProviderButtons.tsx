/**
 * "Continue with Google / GitHub". Plain text, no logos (MULTI_USER.md 11a).
 * Two small forms so each posts its own `provider` value and works without
 * JavaScript. The server action is passed in by the page.
 */
import Icon from "./Icon";

export default function ProviderButtons({
  action,
}: {
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <div className="auth-providers">
      {(
        [
          ["google", "Continue with Google"],
          ["github", "Continue with GitHub"],
        ] as const
      ).map(([provider, label]) => (
        <form key={provider} action={action}>
          <input type="hidden" name="provider" value={provider} />
          <button type="submit" className="button button--secondary button--large button--block">
            {label}
            <Icon name="arrowRight" />
          </button>
        </form>
      ))}
    </div>
  );
}

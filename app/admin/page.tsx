/**
 * Admin: invites and accounts. One page, admin only (loadAdminPage checks the
 * role first). It shows identity and usage metadata and nothing a user
 * practised: no transcripts, feedback, mistakes or vocabulary.
 */
import InviteCreateForm from "@/components/InviteCreateForm";
import { adminMessageFor } from "@/lib/auth/messages";
import { requireAdminPage } from "@/lib/auth/session";
import type { AdminUserRow } from "@/lib/db/admin";
import type { InviteRow } from "@/lib/db/invites";
import { DAY_FORMAT, DATE_TIME_FORMAT } from "@/lib/time";
import {
  clearInviteLabelAction,
  revokeInviteAction,
  setUserDisabledAction,
} from "./actions";
import { loadAdminPage } from "./data";

const INVITE_STATUS: Record<InviteRow["status"], { text: string; badge: string }> = {
  active: { text: "Active", badge: "badge badge--success" },
  expired: { text: "Expired", badge: "badge badge--warning" },
  used_up: { text: "Used up", badge: "badge" },
  revoked: { text: "Revoked", badge: "badge badge--danger" },
};

const PROVIDER_LABEL: Record<AdminUserRow["providers"][number], string> = {
  github: "GitHub",
  google: "Google",
  credentials: "Email and password",
};

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  // The role check runs on the page itself, before any data is loaded.
  await requireAdminPage();
  const [data, query] = await Promise.all([loadAdminPage(), searchParams]);
  const notice = adminMessageFor("notice", query.notice);
  const error = adminMessageFor("error", query.error);

  return (
    <main className="shell">
      <header className="shell__header">
        <h1>Admin</h1>
        <p className="muted">Invites and accounts. You never see anyone&apos;s answers here.</p>
      </header>

      {notice ? (
        <p className="notice notice--success" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="alert" role="alert">
          {error}
        </p>
      ) : null}

      <section className="card admin-section" aria-labelledby="invites-title">
        <h2 id="invites-title">Invites</h2>
        <InviteCreateForm />

        {data.invites.length === 0 ? (
          <p className="muted">No invites yet.</p>
        ) : (
          <ul className="admin-list">
            {data.invites.map((invite) => {
              const status = INVITE_STATUS[invite.status];
              return (
                <li key={invite.id} className="admin-row">
                  <div className="admin-row__main">
                    <p className="admin-row__title">{invite.label ?? "No label"}</p>
                    <p className="admin-row__badges">
                      <span className={status.badge}>{status.text}</span>
                    </p>
                    <p className="muted">
                      Created {DAY_FORMAT.format(invite.createdAt)} &middot;{" "}
                      {invite.usedCount}/{invite.maxUses} uses &middot; Expires{" "}
                      {DATE_TIME_FORMAT.format(invite.expiresAt)}
                    </p>
                  </div>
                  <div className="admin-row__actions">
                    {invite.status === "active" ? (
                      <form action={revokeInviteAction}>
                        <input type="hidden" name="inviteId" value={invite.id} />
                        <button type="submit" className="button button--quiet button--tiny">
                          Revoke
                        </button>
                      </form>
                    ) : null}
                    {invite.label ? (
                      <form action={clearInviteLabelAction}>
                        <input type="hidden" name="inviteId" value={invite.id} />
                        <button type="submit" className="button button--ghost button--tiny">
                          Clear label
                        </button>
                      </form>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card admin-section" aria-labelledby="users-title">
        <h2 id="users-title">Users</h2>
        <p>
          {data.userCount} {data.userCount === 1 ? "account" : "accounts"} in total.
        </p>
        <p className="muted">
          Disabling an account signs that person out at their next request. Their data is
          kept, and enabling the account lets them back in.
        </p>

        <ul className="admin-list">
          {data.users.map((user) => {
            const disabled = user.disabledAt !== null;
            return (
              <li key={user.id} className="admin-row">
                <div className="admin-row__main">
                  <p className="admin-row__title">{user.email}</p>
                  <p className="admin-row__badges">
                    <span
                      className={`badge ${user.emailVerified ? "badge--success" : "badge--warning"}`}
                    >
                      {user.emailVerified ? "Verified" : "Unverified"}
                    </span>
                    <span className={user.role === "admin" ? "badge badge--accent" : "badge"}>
                      {user.role === "admin" ? "Admin" : "User"}
                    </span>
                    <span className={disabled ? "badge badge--danger" : "badge"}>
                      {disabled ? "Disabled" : "Enabled"}
                    </span>
                  </p>
                  <p className="muted">
                    Sign-in:{" "}
                    {user.providers.length > 0
                      ? user.providers.map((p) => PROVIDER_LABEL[p]).join(", ")
                      : "none"}
                  </p>
                  <p className="muted">
                    Joined {DAY_FORMAT.format(user.createdAt)} &middot; Last active{" "}
                    {user.lastActiveAt ? DAY_FORMAT.format(user.lastActiveAt) : "Never"}
                  </p>
                </div>
                {user.role === "admin" ? null : (
                  <div className="admin-row__actions">
                    <form action={setUserDisabledAction}>
                      <input type="hidden" name="userId" value={user.id} />
                      <input type="hidden" name="disabled" value={disabled ? "0" : "1"} />
                      <button
                        type="submit"
                        className={
                          disabled
                            ? "button button--quiet button--tiny"
                            : "button button--danger button--tiny"
                        }
                      >
                        {disabled ? "Enable account" : "Disable and sign out"}
                      </button>
                    </form>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}

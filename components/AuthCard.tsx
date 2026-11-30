/**
 * The shared frame for every signed-out page: one card on ruled paper, a
 * title, an optional lede, and the AI-estimate footnote. Server component.
 */
import type { ReactNode } from "react";
import Icon from "./Icon";

export default function AuthCard({
  id,
  title,
  lede,
  children,
}: {
  id: string;
  title: string;
  lede?: string;
  children: ReactNode;
}) {
  return (
    <main className="login">
      <section className="card login__card" aria-labelledby={id}>
        <div className="login__mark" aria-hidden="true">
          <Icon name="brand" />
        </div>

        <div className="login__heading">
          <p className="eyebrow">IELTS Speaking practice</p>
          <h1 id={id}>{title}</h1>
        </div>

        {lede ? <p className="login__lede">{lede}</p> : null}

        {children}
      </section>

      <p className="login__footnote muted">
        Scores are AI estimates, not official IELTS bands. Not affiliated with
        IELTS, the British Council, IDP or Cambridge.
      </p>
    </main>
  );
}

import type { ReactNode } from 'react';

type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger';

/** 状態は色だけで表さず、必ず文字を入れる（画面設計 4章 表示のルール） */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Card({ title, children, updatedAt, id, className }: {
  title?: ReactNode;
  children: ReactNode;
  updatedAt?: string;
  id?: string;
  className?: string;
}) {
  return (
    <section className={`card ${className ?? ''}`} id={id}>
      {title && <h2 className="card-title">{title}</h2>}
      {children}
      {updatedAt && <p className="updated">最終更新 {updatedAt}</p>}
    </section>
  );
}

export function Banner({ tone = 'warn', children }: { tone?: Tone; children: ReactNode }) {
  return <div className={`banner banner-${tone}`} role="status">{children}</div>;
}

export function PageHeader({ title, sub, back }: { title: string; sub?: ReactNode; back?: ReactNode }) {
  return (
    <header className="page-header">
      {back}
      <h1>{title}</h1>
      {sub && <p className="sub">{sub}</p>}
    </header>
  );
}

export function MockNote({ children }: { children: ReactNode }) {
  return <p className="mock-note">モック：{children}</p>;
}

/** A centred notice used by the neutral store pages (under preparation, unavailable, inactive subscription). */
export function NeutralMessage({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <main className="neutral-page">
      <section className="neutral-card">
        <h1>{title}</h1>
        <p>{body}</p>
        {children}
      </section>
    </main>
  );
}

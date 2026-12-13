export default function Loading() {
  return (
    <main>
      <h1>ads-pilot dashboard</h1>

      <section aria-labelledby="ks-h-skel">
        <h2 id="ks-h-skel">Kill switch</h2>
        <div className="panel" aria-busy="true">
          <div className="skeleton" style={{ width: "10rem", height: "1rem", marginBottom: "0.5rem" }} />
          <div className="skeleton" style={{ width: "14rem", height: "1rem", marginBottom: "0.5rem" }} />
          <div className="skeleton" style={{ width: "6rem", height: "2rem" }} />
        </div>
      </section>

      <section aria-labelledby="camp-h-skel">
        <h2 id="camp-h-skel">Campaigns</h2>
        <div className="table-wrap" aria-busy="true">
          <div className="skeleton" style={{ width: "100%", height: "12rem" }} />
        </div>
      </section>

      <section aria-labelledby="audit-h-skel">
        <h2 id="audit-h-skel">Audit log</h2>
        <div className="table-wrap" aria-busy="true">
          <div className="skeleton" style={{ width: "100%", height: "10rem" }} />
        </div>
      </section>
    </main>
  );
}
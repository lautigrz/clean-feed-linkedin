import type { FeedStats } from "../../types/settings";

interface StatsBarProps {
  stats: FeedStats;
  onReset: () => void;
}

export function StatsBar({ stats, onReset }: StatsBarProps) {
  return (
    <section className="lcf-card">
      <div className="lcf-section-header">
        <span className="lcf-section-title">Resumen del feed</span>
        <button
          type="button"
          className="lcf-link-btn"
          onClick={onReset}
          title="Reiniciar contadores"
        >
          Reiniciar
        </button>
      </div>
      <div className="lcf-stats-grid">
        <div className="lcf-stat">
          <span className="lcf-stat__value">{stats.analyzed}</span>
          <span className="lcf-stat__label">Analizadas</span>
        </div>
        <div className="lcf-stat">
          <span className="lcf-stat__value lcf-stat__value--muted">
            {stats.hidden}
          </span>
          <span className="lcf-stat__label">Ocultadas</span>
        </div>
        <div className="lcf-stat lcf-stat--accent">
          <span className="lcf-stat__value lcf-stat__value--accent">
            {stats.jobsFound}
          </span>
          <span className="lcf-stat__label">Oportunidades</span>
        </div>
      </div>
    </section>
  );
}

import type { FeedStats } from "../../types/settings";

interface UsageDashboardProps {
  stats: FeedStats;
  modelName?: string;
  onReset: () => void;
}

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

function formatUsd(amount: number): string {
  if (amount === 0) return "$0.0000";
  if (amount < 0.0001) return `$${amount.toFixed(6)}`;
  if (amount < 0.01) return `$${amount.toFixed(5)}`;
  return `$${amount.toFixed(4)}`;
}

export function UsageDashboard({
  stats,
  modelName,
  onReset,
}: UsageDashboardProps) {
  const todayKey = new Date().toISOString().slice(0, 10);
  const isToday = stats.todayDate === todayKey;
  const todayTokens = isToday ? stats.todayInputTokens : 0;
  const todayCost = isToday ? stats.todayCostUsd : 0;
  const todayCalls = isToday ? stats.todayApiCalls : 0;

  const totalRequests = stats.apiCalls + stats.cacheHits;
  const cacheSavingsPct =
    totalRequests > 0 ? Math.round((stats.cacheHits / totalRequests) * 100) : 0;
  const avgTokensPerPost =
    stats.apiCalls > 0 ? Math.round(stats.totalInputTokens / stats.apiCalls) : 0;
  const avgLatencyMs =
    stats.apiCalls > 0 ? Math.round(stats.totalLatencyMs / stats.apiCalls) : 0;

  return (
    <section className="lcf-card lcf-usage">
      <div className="lcf-section-header">
        <span className="lcf-section-title">Consumo de Jev</span>
        <button
          type="button"
          className="lcf-link-btn"
          onClick={onReset}
          title="Reiniciar métricas de consumo"
        >
          Reiniciar
        </button>
      </div>

      <div className="lcf-usage-hero">
        <div className="lcf-usage-hero__block">
          <span className="lcf-usage-hero__label">Gasto estimado total</span>
          <span className="lcf-usage-hero__cost">
            {formatUsd(stats.estimatedCostUsd)}
          </span>
          <span className="lcf-usage-hero__sub">
            {formatTokens(stats.totalInputTokens)} tokens entrada ·{" "}
            {stats.apiCalls} llamadas
          </span>
        </div>
        <div className="lcf-usage-hero__divider" />
        <div className="lcf-usage-hero__block lcf-usage-hero__block--right">
          <span className="lcf-usage-hero__label">Hoy</span>
          <span className="lcf-usage-hero__today">{formatUsd(todayCost)}</span>
          <span className="lcf-usage-hero__sub">
            {formatTokens(todayTokens)} tokens · {todayCalls} llamadas
          </span>
        </div>
      </div>

      <div className="lcf-usage-cache">
        <div className="lcf-usage-cache__top">
          <span>Ahorro por caché local</span>
          <strong>
            {cacheSavingsPct}% ({stats.cacheHits} hits)
          </strong>
        </div>
        <div className="lcf-progress">
          <div
            className="lcf-progress__fill"
            style={{ width: `${cacheSavingsPct}%` }}
          />
        </div>
      </div>

      <div className="lcf-usage-metrics">
        <div className="lcf-usage-metric">
          <span className="lcf-usage-metric__label">Tokens / post</span>
          <span className="lcf-usage-metric__value">
            {avgTokensPerPost > 0 ? formatTokens(avgTokensPerPost) : "—"}
          </span>
        </div>
        <div className="lcf-usage-metric">
          <span className="lcf-usage-metric__label">Latencia media</span>
          <span className="lcf-usage-metric__value">
            {avgLatencyMs > 0 ? `${avgLatencyMs} ms` : "—"}
          </span>
        </div>
        <div className="lcf-usage-metric">
          <span className="lcf-usage-metric__label">Modelo</span>
          <span className="lcf-usage-metric__value">
            {modelName ?? "jev-latest"}
          </span>
        </div>
      </div>

      <p className="lcf-usage-note">
        Estimación basada en tarifa oficial de Jev ($0.042 / 1M tokens de
        entrada, output gratis). Configurable en{" "}
        <code>JEV_PRICE_PER_1M_INPUT_TOKENS</code>.
      </p>
    </section>
  );
}

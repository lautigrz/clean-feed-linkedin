import { useCallback, useEffect, useState } from "react";
import type { BackendHealthStatus, PostCategory } from "../types/classification";
import type {
  ExtensionMessage,
  HealthResponse,
  HiddenPostsResponse,
  SettingsResponse,
  StatsResponse,
} from "../types/messages";
import {
  DEFAULT_SETTINGS,
  DEFAULT_STATS,
  type ExtensionSettings,
  type FeedStats,
  type FilterMode,
  type HiddenPostRecord,
} from "../types/settings";
import { CategoryConfig } from "./components/CategoryConfig";
import { HiddenPostsList } from "./components/HiddenPostsList";
import { ModeSelector } from "./components/ModeSelector";
import { StatsBar } from "./components/StatsBar";
import { UsageDashboard } from "./components/UsageDashboard";

type ActiveTab = "filter" | "hidden" | "usage" | "advanced";

async function sendMsg<T>(message: ExtensionMessage): Promise<T | null> {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return null;
  }
  try {
    return (await chrome.runtime.sendMessage(message)) as T;
  } catch {
    return null;
  }
}

export function App() {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [stats, setStats] = useState<FeedStats>(DEFAULT_STATS);
  const [hiddenPosts, setHiddenPosts] = useState<HiddenPostRecord[]>([]);
  const [health, setHealth] = useState<BackendHealthStatus | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("filter");
  const [backendUrlInput, setBackendUrlInput] = useState(
    DEFAULT_SETTINGS.backendUrl,
  );
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true);
    const res = await sendMsg<HealthResponse>({ type: "GET_HEALTH" });
    if (res?.health) {
      setHealth(res.health);
    }
    setCheckingHealth(false);
  }, []);

  const loadAll = useCallback(async () => {
    const [settingsRes, statsRes, hiddenRes] = await Promise.all([
      sendMsg<SettingsResponse>({ type: "GET_SETTINGS" }),
      sendMsg<StatsResponse>({ type: "GET_STATS" }),
      sendMsg<HiddenPostsResponse>({ type: "GET_HIDDEN_POSTS" }),
    ]);

    if (settingsRes?.settings) {
      setSettings(settingsRes.settings);
      setBackendUrlInput(settingsRes.settings.backendUrl);
    }
    if (statsRes?.stats) {
      setStats(statsRes.stats);
    }
    if (hiddenRes?.posts) {
      setHiddenPosts(hiddenRes.posts);
    }
    void refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const patchSettings = async (partial: Partial<ExtensionSettings>) => {
    const res = await sendMsg<SettingsResponse>({
      type: "UPDATE_SETTINGS",
      settings: partial,
    });
    if (res?.settings) {
      setSettings(res.settings);
    }
  };

  const handleToggleEnabled = () => {
    void patchSettings({ enabled: !settings.enabled });
  };

  const handleModeChange = (mode: FilterMode) => {
    void patchSettings({ mode });
  };

  const handleToggleCategory = (category: PostCategory, value: boolean) => {
    void patchSettings({
      customCategories: {
        ...settings.customCategories,
        [category]: value,
      },
    });
  };

  const handleResetStats = async () => {
    const res = await sendMsg<StatsResponse>({ type: "RESET_STATS" });
    if (res?.stats) {
      setStats(res.stats);
    }
  };

  const handleRestorePost = async (hash: string) => {
    await sendMsg({ type: "RESTORE_POST", hash });
    const [hiddenRes, statsRes] = await Promise.all([
      sendMsg<HiddenPostsResponse>({ type: "GET_HIDDEN_POSTS" }),
      sendMsg<StatsResponse>({ type: "GET_STATS" }),
    ]);
    if (hiddenRes?.posts) setHiddenPosts(hiddenRes.posts);
    if (statsRes?.stats) setStats(statsRes.stats);
  };

  const handleSaveAdvanced = async () => {
    await patchSettings({ backendUrl: backendUrlInput.trim() || DEFAULT_SETTINGS.backendUrl });
    void refreshHealth();
  };

  const handleClearCache = async () => {
    await sendMsg({ type: "CLEAR_CACHE" });
    setCacheMessage("Caché local limpiada");
    setTimeout(() => setCacheMessage(null), 2200);
  };

  const statusTone = health?.jevConnected
    ? "online"
    : health?.backendReachable
      ? "warn"
      : "offline";

  const statusText = checkingHealth
    ? "Verificando Jev..."
    : health?.jevConnected
      ? `Jev conectado (${health.model ?? "jev"})`
      : health?.backendReachable
        ? health.error ?? "Backend activo, Jev sin conexión"
        : "Backend desconectado";

  return (
    <div className="lcf-popup">
      <header className="lcf-header">
        <div className="lcf-brand">
          <img
            src="/icons/icon48.png"
            alt="LinkedIn Clean Feed"
            className="lcf-brand__icon"
            width={28}
            height={28}
          />
          <div>
            <h1 className="lcf-title">LinkedIn Clean Feed</h1>
            <div className="lcf-status-row">
              <span className={`lcf-status-dot lcf-status-dot--${statusTone}`} />
              <span className="lcf-status-text" title={health?.error}>
                {statusText}
              </span>
              <button
                type="button"
                className="lcf-icon-btn"
                onClick={() => void refreshHealth()}
                title="Comprobar conexión con Jev"
                aria-label="Comprobar conexión con Jev"
              >
                ↻
              </button>
            </div>
          </div>
        </div>

        <label className="lcf-switch" title="Activar o desactivar el filtro">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={handleToggleEnabled}
          />
          <span className="lcf-switch__slider" />
        </label>
      </header>

      <StatsBar stats={stats} onReset={() => void handleResetStats()} />

      <nav className="lcf-tabs" aria-label="Secciones">
        <button
          type="button"
          className={`lcf-tab ${activeTab === "filter" ? "lcf-tab--active" : ""}`}
          onClick={() => setActiveTab("filter")}
        >
          Filtro
        </button>
        <button
          type="button"
          className={`lcf-tab ${activeTab === "hidden" ? "lcf-tab--active" : ""}`}
          onClick={() => setActiveTab("hidden")}
        >
          Ocultadas ({hiddenPosts.filter((p) => !p.restored).length})
        </button>
        <button
          type="button"
          className={`lcf-tab ${activeTab === "usage" ? "lcf-tab--active" : ""}`}
          onClick={() => setActiveTab("usage")}
        >
          Consumo
        </button>
        <button
          type="button"
          className={`lcf-tab ${activeTab === "advanced" ? "lcf-tab--active" : ""}`}
          onClick={() => setActiveTab("advanced")}
        >
          Ajustes
        </button>
      </nav>

      <main className="lcf-content">
        {activeTab === "filter" && (
          <>
            <ModeSelector mode={settings.mode} onChange={handleModeChange} />
            <CategoryConfig
              mode={settings.mode}
              customCategories={settings.customCategories}
              onToggleCategory={handleToggleCategory}
            />
          </>
        )}

        {activeTab === "hidden" && (
          <HiddenPostsList
            posts={hiddenPosts}
            onRestore={(hash) => void handleRestorePost(hash)}
          />
        )}

        {activeTab === "usage" && (
          <UsageDashboard
            stats={stats}
            modelName={health?.model}
            onReset={() => void handleResetStats()}
          />
        )}

        {activeTab === "advanced" && (
          <section className="lcf-card lcf-advanced">
            <label className="lcf-field-toggle">
              <span>Mostrar etiqueta de motivo en publicaciones visibles</span>
              <input
                type="checkbox"
                checked={settings.showReasonBadges}
                onChange={(e) =>
                  void patchSettings({ showReasonBadges: e.target.checked })
                }
              />
            </label>

            <div className="lcf-field">
              <label htmlFor="backendUrl">URL del backend local</label>
              <div className="lcf-input-row">
                <input
                  id="backendUrl"
                  type="url"
                  value={backendUrlInput}
                  onChange={(e) => setBackendUrlInput(e.target.value)}
                  placeholder="http://localhost:3001"
                />
                <button
                  type="button"
                  className="lcf-primary-btn"
                  onClick={() => void handleSaveAdvanced()}
                >
                  Guardar
                </button>
              </div>
            </div>

            <div className="lcf-field">
              <label htmlFor="rateLimit">
                Límite de solicitudes/minuto ({settings.maxRequestsPerMinute})
              </label>
              <input
                id="rateLimit"
                type="range"
                min={10}
                max={120}
                step={10}
                value={settings.maxRequestsPerMinute}
                onChange={(e) =>
                  void patchSettings({
                    maxRequestsPerMinute: Number(e.target.value),
                  })
                }
              />
            </div>

            <div className="lcf-advanced-footer">
              <button
                type="button"
                className="lcf-secondary-btn"
                onClick={() => void handleClearCache()}
              >
                Limpiar caché local
              </button>
              {cacheMessage && (
                <span className="lcf-toast">{cacheMessage}</span>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

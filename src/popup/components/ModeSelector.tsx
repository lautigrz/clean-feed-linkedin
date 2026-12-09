import type { FilterMode } from "../../types/settings";

interface ModeSelectorProps {
  mode: FilterMode;
  onChange: (mode: FilterMode) => void;
}

const MODES: Array<{ id: FilterMode; label: string; description: string }> = [
  {
    id: "strict",
    label: "Estricto",
    description: "Solo ofertas laborales, recruiters, freelance y remoto.",
  },
  {
    id: "professional",
    label: "Profesional",
    description: "Oportunidades + contenido técnico y consejos de valor.",
  },
  {
    id: "custom",
    label: "Personalizado",
    description: "Elegí exactamente qué categorías mostrar u ocultar.",
  },
];

export function ModeSelector({ mode, onChange }: ModeSelectorProps) {
  const active = MODES.find((m) => m.id === mode);

  return (
    <section className="lcf-card">
      <div className="lcf-section-header">
        <span className="lcf-section-title">Modo de filtrado</span>
      </div>
      <div className="lcf-segmented" role="radiogroup" aria-label="Modo de filtrado">
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={mode === item.id}
            className={`lcf-segmented__btn ${
              mode === item.id ? "lcf-segmented__btn--active" : ""
            }`}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {active && <p className="lcf-helper">{active.description}</p>}
    </section>
  );
}

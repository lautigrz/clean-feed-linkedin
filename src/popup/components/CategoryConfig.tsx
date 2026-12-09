import {
  CATEGORY_LABELS,
  POST_CATEGORIES,
  type PostCategory,
} from "../../types/classification";
import type { FilterMode } from "../../types/settings";

interface CategoryConfigProps {
  mode: FilterMode;
  customCategories: Record<PostCategory, boolean>;
  onToggleCategory: (category: PostCategory, value: boolean) => void;
}

const STRICT_SHOWN = new Set<PostCategory>([
  "JOB_OFFER",
  "RECRUITER_SEARCH",
  "FREELANCE",
  "REMOTE_JOB",
]);

const PROFESSIONAL_SHOWN = new Set<PostCategory>([
  "JOB_OFFER",
  "RECRUITER_SEARCH",
  "FREELANCE",
  "REMOTE_JOB",
  "TECHNICAL_CONTENT",
  "CAREER_ADVICE",
]);

export function CategoryConfig({
  mode,
  customCategories,
  onToggleCategory,
}: CategoryConfigProps) {
  const isEditable = mode === "custom";

  const isCategoryShown = (category: PostCategory): boolean => {
    if (mode === "strict") return STRICT_SHOWN.has(category);
    if (mode === "professional") return PROFESSIONAL_SHOWN.has(category);
    return customCategories[category];
  };

  return (
    <section className="lcf-card">
      <div className="lcf-section-header">
        <span className="lcf-section-title">Categorías</span>
        <span className="lcf-pill-muted">
          {isEditable ? "Editable" : `Preset ${mode === "strict" ? "Estricto" : "Profesional"}`}
        </span>
      </div>

      <div className="lcf-category-list">
        {POST_CATEGORIES.map((category) => {
          const checked = isCategoryShown(category);
          return (
            <label
              key={category}
              className={`lcf-category-item ${
                !isEditable ? "lcf-category-item--readonly" : ""
              }`}
            >
              <span className="lcf-category-item__label">
                {CATEGORY_LABELS[category]}
              </span>
              <input
                type="checkbox"
                checked={checked}
                disabled={!isEditable}
                onChange={(e) => onToggleCategory(category, e.target.checked)}
              />
            </label>
          );
        })}
      </div>
    </section>
  );
}

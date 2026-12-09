import { CATEGORY_LABELS } from "../../types/classification";
import type { HiddenPostRecord } from "../../types/settings";

interface HiddenPostsListProps {
  posts: HiddenPostRecord[];
  onRestore: (hash: string) => void;
}

export function HiddenPostsList({ posts, onRestore }: HiddenPostsListProps) {
  const hiddenOnly = posts.filter((item) => !item.restored);

  return (
    <section className="lcf-card">
      <div className="lcf-section-header">
        <span className="lcf-section-title">
          Ocultadas recientemente ({hiddenOnly.length})
        </span>
      </div>

      {hiddenOnly.length === 0 ? (
        <p className="lcf-empty">
          No hay publicaciones ocultadas pendientes de recuperar.
        </p>
      ) : (
        <ul className="lcf-hidden-list">
          {hiddenOnly.slice(0, 12).map((post) => (
            <li key={post.hash} className="lcf-hidden-item">
              <div className="lcf-hidden-item__meta">
                <span className="lcf-hidden-item__cat">
                  {CATEGORY_LABELS[post.category]}
                </span>
                {post.authorName && (
                  <span className="lcf-hidden-item__author">
                    {post.authorName}
                  </span>
                )}
              </div>
              <p className="lcf-hidden-item__snippet">{post.snippet}</p>
              <div className="lcf-hidden-item__footer">
                <span className="lcf-hidden-item__reason">{post.reason}</span>
                <button
                  type="button"
                  className="lcf-restore-btn"
                  onClick={() => onRestore(post.hash)}
                >
                  Mostrar nuevamente
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

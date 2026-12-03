import { useNavigate } from 'react-router-dom';
import { useApp } from '../state/AppState';

/** モックの通知を画面内にも表示する（通知が未許可の環境でも動きを確認できるように） */
export function Toasts() {
  const { toasts, dismissToast } = useApp();
  const navigate = useNavigate();
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <button
          key={t.id}
          className="toast"
          onClick={() => {
            dismissToast(t.id);
            navigate(t.notification.url.replace(/#.*$/, ''), { state: { hash: t.notification.url.split('#')[1] } });
          }}
        >
          <strong>{t.notification.title}</strong>
          {t.notification.body && <span>{t.notification.body}</span>}
          {t.note && <small>{t.note}</small>}
        </button>
      ))}
    </div>
  );
}

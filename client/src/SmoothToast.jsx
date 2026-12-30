import { useEffect, useState } from "react";

export default function SmoothToast({ toast, onClose }) {
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (!toast) return undefined;
    const t1 = setTimeout(() => setClosing(true), 3400);
    const t2 = setTimeout(() => onClose(), 3750);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [toast, onClose]);

  if (!toast) return null;

  const tone = toast.tone || "success";
  return (
    <div
      className={`smooth-toast ${tone}${closing ? " closing" : ""}`}
      role="status"
      aria-live="polite"
      onClick={() => {
        setClosing(true);
        setTimeout(() => onClose(), 260);
      }}
    >
      <span className="toast-emoji" aria-hidden="true">
        {toast.emoji || "✅"}
      </span>
      <div className="toast-body">
        <strong>{toast.title}</strong>
        {toast.detail && <span>{toast.detail}</span>}
      </div>
      <span className="toast-close" aria-hidden="true">×</span>
      <span className="toast-progress" />
    </div>
  );
}

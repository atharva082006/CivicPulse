import { CheckCircle2, Info, X } from 'lucide-react';
import React from 'react';

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'success' | 'info' | 'error';
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
}) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
    >
      {toasts.map((toast) => {
        const tone = toast.tone ?? 'info';
        const toneStyle =
          tone === 'error'
            ? 'border-[#F2CFC8] bg-[#FCECE9] text-[#9E3524]'
            : tone === 'success'
            ? 'border-[#CFE3D6] bg-[#EBF4EE] text-[#2F6844]'
            : 'border-[#E5E2DC] bg-white text-[#1F1E1D]';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start justify-between gap-3 px-4 py-3 rounded-xl border animate-fade-in ${toneStyle}`}
          >
            <div className="flex items-start gap-2.5 text-xs leading-relaxed">
              {tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="p-0.5 opacity-70 hover:opacity-100 transition-opacity cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

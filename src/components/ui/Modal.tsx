import { X } from 'lucide-react';
import React from 'react';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidthClass = 'max-w-md',
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1E1D]/35 backdrop-blur-[1px] p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`relative z-10 w-full ${maxWidthClass} bg-[#FAF9F5] border border-[#E5E2DC] rounded-2xl overflow-hidden`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E2DC] bg-white">
          <h2 className="text-lg font-medium text-[#1F1E1D]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#757169] hover:text-[#1F1E1D] rounded-xl hover:bg-[#F2EFE8] transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 bg-white">{children}</div>
      </div>
    </div>
  );
};

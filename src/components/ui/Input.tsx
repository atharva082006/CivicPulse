import React from 'react';

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
}

export const Input: React.FC<InputProps> = ({
  label,
  hint,
  id,
  className = '',
  ...rest
}) => {
  return (
    <div className="space-y-1.5">
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-medium text-[#57544F]"
        >
          {label}
        </label>
      )}
      <input
        id={id}
        className={`w-full px-3.5 py-2.5 text-sm bg-white text-[#1F1E1D] placeholder:text-[#969188] border border-[#E5E2DC] rounded-xl transition-colors focus:outline-none focus:border-[#D97757] focus:ring-2 focus:ring-[#D97757]/15 ${className}`}
        {...rest}
      />
      {hint && <p className="text-xs text-[#757169]">{hint}</p>}
    </div>
  );
};

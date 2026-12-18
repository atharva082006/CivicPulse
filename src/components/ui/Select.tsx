import React from 'react';

export interface SelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
}

export const Select: React.FC<SelectProps> = ({
  label,
  hint,
  id,
  className = '',
  children,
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
      <select
        id={id}
        className={`w-full px-3.5 py-2.5 text-sm bg-white text-[#1F1E1D] border border-[#E5E2DC] rounded-xl transition-colors focus:outline-none focus:border-[#D97757] focus:ring-2 focus:ring-[#D97757]/15 ${className}`}
        {...rest}
      >
        {children}
      </select>
      {hint && <p className="text-xs text-[#757169]">{hint}</p>}
    </div>
  );
};

import React from 'react';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}) => {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-xl transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D97757]/40 disabled:opacity-55 disabled:pointer-events-none whitespace-nowrap shrink-0 cursor-pointer';

  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-6 py-3 text-sm',
  }[size];

  const variants = {
    primary: 'bg-[#D97757] text-white hover:bg-[#C66546] border border-transparent',
    secondary:
      'bg-white text-[#1F1E1D] border border-[#E5E2DC] hover:bg-[#F4F1EA] hover:border-[#D6D2C9]',
    ghost:
      'bg-transparent text-[#57544F] hover:text-[#1F1E1D] hover:bg-[#F2EFE8] border border-transparent',
  }[variant];

  return (
    <button
      type={type}
      className={`${base} ${sizes} ${variants} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
};

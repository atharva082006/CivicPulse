import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: 'none' | 'sm' | 'md' | 'lg';
  tone?: 'paper' | 'tinted';
}

export const Card: React.FC<CardProps> = ({
  padding = 'md',
  tone = 'paper',
  className = '',
  children,
  ...rest
}) => {
  const paddings = {
    none: '',
    sm: 'p-4',
    md: 'p-6',
    lg: 'p-8',
  }[padding];

  const tones = {
    paper: 'bg-white',
    tinted: 'bg-[#F5F3EC]',
  }[tone];

  return (
    <div
      className={`rounded-2xl border border-[#E5E2DC] transition-colors duration-150 ${tones} ${paddings} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

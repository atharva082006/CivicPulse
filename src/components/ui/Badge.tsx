import React from 'react';
import type { IssueStatus, SeverityLabel } from '../../types.ts';

type BadgeTone =
  | SeverityLabel
  | IssueStatus
  | 'neutral'
  | 'accent';

export interface BadgeProps {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  // Muted severity colors
  critical: 'bg-[#FCECE9] text-[#9E3524] border-[#F2CFC8]',
  high: 'bg-[#FBF1E3] text-[#8F5519] border-[#EFE0C5]',
  medium: 'bg-[#F3F1EA] text-[#5B564D] border-[#E4E0D5]',
  low: 'bg-[#F5F4F0] text-[#6B675E] border-[#E6E3DC]',
  // Muted status colors
  open: 'bg-[#FCECE9] text-[#9E3524] border-[#F2CFC8]',
  assigned: 'bg-[#FBF1E3] text-[#8F5519] border-[#EFE0C5]',
  in_progress: 'bg-[#EEF2F6] text-[#355474] border-[#D9E2EC]',
  resolved: 'bg-[#EBF4EE] text-[#2F6844] border-[#CFE3D6]',
  // Generic
  neutral: 'bg-[#F5F3EC] text-[#57544F] border-[#E5E2DC]',
  accent: 'bg-[#FBF0EC] text-[#A84D30] border-[#F2D6CC]',
};

export const Badge: React.FC<BadgeProps> = ({
  tone = 'neutral',
  children,
  className = '',
}) => {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-medium rounded-lg border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

import React from 'react';
import { UtensilsCrossed } from 'lucide-react';

export type FoodFaxLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface FoodFaxLogoProps {
  size?: FoodFaxLogoSize;
  className?: string;
  withShadow?: boolean;
}

const SIZE_CLASSES: Record<FoodFaxLogoSize, { box: string; icon: string; radius: string }> = {
  xs: { box: 'w-6 h-6', icon: 'w-3.5 h-3.5', radius: 'rounded-lg' },
  sm: { box: 'w-8 h-8', icon: 'w-4 h-4', radius: 'rounded-xl' },
  md: { box: 'w-11 h-11', icon: 'w-5.5 h-5.5', radius: 'rounded-2xl' },
  lg: { box: 'w-14 h-14', icon: 'w-7 h-7', radius: 'rounded-2xl' },
  xl: { box: 'w-16 h-16', icon: 'w-8 h-8', radius: 'rounded-[18px]' },
};

/**
 * Canonical FoodFax brand mark:
 * Orange rounded-square (#EA580C) with crisp white crossed fork & knife icon.
 */
export const FoodFaxLogo: React.FC<FoodFaxLogoProps> = ({
  size = 'sm',
  className = '',
  withShadow = true,
}) => {
  const cfg = SIZE_CLASSES[size];
  return (
    <span
      className={`${cfg.box} ${cfg.radius} bg-orange-600 text-white inline-flex items-center justify-center shrink-0 ${
        withShadow ? 'shadow-sm shadow-orange-600/25' : ''
      } ${className}`}
      aria-hidden="true"
    >
      <UtensilsCrossed className={`${cfg.icon} stroke-[2.2]`} />
    </span>
  );
};

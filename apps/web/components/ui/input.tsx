'use client';

import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', label, error, helperText, ...props }, ref) => {
    const [showPassword, setShowPassword] = useState(false);
    const isPassword = type === 'password';
    const resolvedType = isPassword && showPassword ? 'text' : type;

    return (
      <div className="w-full min-w-0">
        {label && (
          <label className="block text-xs font-semibold uppercase tracking-wider text-[#29252A] mb-1.5">
            {label}
          </label>
        )}
        <div className="relative">
          <input
            type={resolvedType}
            ref={ref}
            className={cn(
              'w-full px-4 py-2.5 bg-white border border-[#EEE6E9] rounded-xl text-base sm:text-sm text-[#29252A] placeholder-[#817781]/60 transition-colors motion-reduce:transition-none',
              'focus:outline-none focus:border-[#E85D8E] focus:ring-2 focus:ring-[#E85D8E]/20',
              isPassword && 'pr-12',
              error && 'border-[#DC5151] focus:border-[#DC5151] focus:ring-[#DC5151]/20',
              className
            )}
            {...props}
          />
          {isPassword && (
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex items-center justify-center min-w-[44px] min-h-[44px] px-3 text-[#5E545E] hover:text-[#C83F72] rounded-r-xl transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E85D8E]/50"
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Eye className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
        {error ? (
          <p className="mt-1 text-xs text-[#DC5151]">{error}</p>
        ) : helperText ? (
          <p className="mt-1 text-xs text-[#817781]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);

Input.displayName = 'Input';

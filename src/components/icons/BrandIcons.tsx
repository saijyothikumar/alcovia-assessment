import React from 'react';

interface IconProps {
  className?: string;
}

export function OrgMark({ className = 'h-6 w-6' }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="8" fill="#08261e" />
      <circle cx="16" cy="16" r="7.5" stroke="#eabf36" strokeWidth="2.4" />
      <circle cx="16" cy="16" r="2.5" fill="#eabf36" />
    </svg>
  );
}

export function WhatsAppMark({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path
        d="M12 2.5C6.75 2.5 2.5 6.66 2.5 11.79C2.5 13.68 3.08 15.44 4.08 16.92L3 21.2L7.45 20.14C8.83 20.88 10.37 21.29 12 21.29C17.25 21.29 21.5 17.13 21.5 12C21.5 6.87 17.25 2.5 12 2.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M9.4 8.7C9.15 8.2 8.95 8.22 8.72 8.22C8.32 8.22 7.82 8.58 7.64 9.13C7.42 9.81 7.6 10.95 8.65 12.27C9.7 13.59 11.2 14.78 13.02 15.32C14.12 15.65 14.95 15.53 15.54 15.14C16.05 14.8 16.35 14.2 16.43 13.84C16.51 13.48 16.38 13.3 16.12 13.18L14.73 12.53C14.48 12.42 14.32 12.46 14.15 12.68L13.65 13.33C13.52 13.49 13.36 13.52 13.15 13.42C12.3 13.02 11.15 12.1 10.55 11.15C10.42 10.95 10.46 10.78 10.61 10.62L11.08 10.08C11.22 9.91 11.24 9.73 11.14 9.52L10.45 8.15"
        fill="currentColor"
      />
    </svg>
  );
}

export function RazorpayMark({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M14.8 3L9.2 14.1H13.4L10.3 21L18.8 10.2H14.1L17.4 3H14.8Z" fill="currentColor" />
      <path d="M5 17.5L8.4 10.6H11L7.6 17.5H5Z" fill="currentColor" fillOpacity="0.6" />
    </svg>
  );
}

export function MailMark({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.75" />
      <path d="M4.5 7L12 12.5L19.5 7" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function AndroidMark({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d="M7.5 6.5L5.8 4.2M16.5 6.5L18.2 4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path
        d="M5.5 12.5C5.5 8.9 8.4 6 12 6C15.6 6 18.5 8.9 18.5 12.5V18.5C18.5 19.3 17.8 20 17 20H7C6.2 20 5.5 19.3 5.5 18.5V12.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <circle cx="9.6" cy="10.2" r="1" fill="currentColor" />
      <circle cx="14.4" cy="10.2" r="1" fill="currentColor" />
      <path d="M5.5 13H18.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

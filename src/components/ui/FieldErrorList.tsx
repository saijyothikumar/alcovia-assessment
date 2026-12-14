'use client';

interface FieldErrorListProps {
  errors?: Record<string, string[] | undefined> | null;
  className?: string;
}

/**
 * Renders server-side field validation errors inside drawers and forms.
 */
export function FieldErrorList({ errors, className = '' }: FieldErrorListProps) {
  if (!errors) return null;
  const entries = Object.entries(errors).filter(
    ([, msgs]) => Array.isArray(msgs) && msgs.length > 0
  );
  if (entries.length === 0) return null;

  return (
    <div
      className={`rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 ${className}`.trim()}
      role="alert"
    >
      <p className="font-semibold">Please fix the following field(s):</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {entries.map(([field, msgs]) => (
          <li key={field}>
            <strong>{field}</strong>: {msgs![0]}
          </li>
        ))}
      </ul>
    </div>
  );
}

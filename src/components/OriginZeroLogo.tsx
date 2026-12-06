export function OriginZeroLogo({className = 'h-6 w-6'}: {className?: string}) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="7" fill="#09090B" />
      {/* Three incoming retrieval paths */}
      <path
        d="M6 10H12.5"
        stroke="#71717A"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M6 16H11"
        stroke="#A1A1AA"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M6 22H12.5"
        stroke="#71717A"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      {/* OriginZero adaptive routing ring */}
      <circle
        cx="16"
        cy="16"
        r="5.5"
        stroke="#FFFFFF"
        strokeWidth="2.25"
      />
      {/* Unified optimal output beam */}
      <path
        d="M21.5 16H26.5"
        stroke="#3B82F6"
        strokeWidth="2.25"
        strokeLinecap="round"
      />
      <circle cx="16" cy="16" r="1.75" fill="#3B82F6" />
    </svg>
  );
}

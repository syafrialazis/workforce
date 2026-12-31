export function Brand() {
  return (
    <div className="flex items-center gap-3 text-lg font-bold tracking-tight text-[#112c53]">
      <svg viewBox="0 0 44 44" className="shrink-0" width="40" height="40" aria-hidden="true">
        <rect width="44" height="44" rx="13" fill="#1166e8" />
        <path
          fill="none"
          stroke="white"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="m9 16 6 14 7-16 7 16 6-14"
        />
      </svg>
      <span className="group-data-[collapsible=icon]:sr-only">Workforce</span>
    </div>
  );
}

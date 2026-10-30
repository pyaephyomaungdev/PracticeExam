export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} role="img" aria-label="Practice Exam">
      <rect width="32" height="32" fill="#BE185D" />
      <ellipse cx="16" cy="8" rx="9" ry="3.2" fill="none" stroke="#fff" strokeWidth="1.8" />
      <ellipse cx="16" cy="16" rx="9" ry="3.2" fill="#fff" stroke="#fff" strokeWidth="1.8" />
      <ellipse cx="16" cy="24" rx="9" ry="3.2" fill="none" stroke="#fff" strokeWidth="1.8" />
    </svg>
  );
}

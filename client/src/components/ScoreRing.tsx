export function ScoreRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  const strokeColor =
    clamped >= 90 ? '#166534' : clamped >= 70 ? '#A16207' : '#B91C1C';

  return (
    <div className="summary-card score-ring-card">
      <svg
        width="64"
        height="64"
        viewBox="0 0 64 64"
        style={{ flexShrink: 0 }}
        role="img"
        aria-label={`Automated-check score ${clamped} out of 100 (not a conformance score)`}
      >
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth="6"
        />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 32 32)"
        />
        <text
          x="32"
          y="38"
          textAnchor="middle"
          fill="#1F2937"
          fontSize="17"
          fontWeight="700"
        >
          {clamped}
        </text>
      </svg>
      <div style={{ minWidth: 0 }}>
        <div className="summary-card-label">Automated-check score</div>
        <div className="field-hint">Not a conformance score</div>
      </div>
    </div>
  );
}

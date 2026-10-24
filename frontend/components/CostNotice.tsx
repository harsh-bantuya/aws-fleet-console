export default function CostNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs text-pending bg-pending/10 border border-pending/30 rounded px-3 py-2 mb-3">
      {children} — listing/viewing is always free; this action provisions or resizes a billable AWS resource.
    </p>
  );
}

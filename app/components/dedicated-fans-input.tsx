/**
 * Dedicated Fans input, shared by the draft page (/teams/new) and the
 * registration page (/teams/register). The first fan is always free; only the
 * draft passes a `costPerFan` (extras spend draft budget), registration
 * declares an existing squad so no price applies.
 */
export function DedicatedFansInput(props: {
  name: string;
  value: number;
  max: number;
  costPerFan?: number;
  onChange: (value: number) => void;
}) {
  const { name, value, max, costPerFan, onChange } = props;
  const extra = Math.max(0, value - 1) * (costPerFan ?? 0);
  return (
    <label className="block text-sm">
      <span className="block text-muted">Dedicated Fans</span>
      <input
        type="number"
        min={1}
        max={max}
        name={name}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full rounded border border-line bg-surface px-2 py-1"
      />
      <span className="mt-1 block text-xs text-muted">
        {costPerFan !== undefined
          ? value > 1
            ? `+${extra.toLocaleString()} gp of the draft budget (max ${max})`
            : `First fan free; each extra ${costPerFan.toLocaleString()} gp (max ${max})`
          : `1 to ${max}`}
      </span>
    </label>
  );
}

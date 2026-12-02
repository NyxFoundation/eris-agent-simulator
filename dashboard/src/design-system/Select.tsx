import type { ChangeEventHandler, CSSProperties } from "react";

export interface SelectOption {
  label: string;
  value: string;
  /** An option that exists but cannot be chosen right now — offered greyed rather than removed, so
   * the list does not silently change length and leave the absence unexplained. */
  disabled?: boolean;
  /** Hover text — where a display name keeps the underlying id one hover away. */
  title?: string;
}

export function Select({
  label,
  value,
  options,
  onChange,
  disabled = false,
  style,
  ariaLabel,
  compact = false,
}: {
  label?: string;
  /** The accessible name when there is no visible label. */
  ariaLabel?: string;
  /** A shorter control, for a select that sits inline beside a heading. */
  compact?: boolean;
  value?: string;
  options: SelectOption[];
  onChange?: ChangeEventHandler<HTMLSelectElement>;
  disabled?: boolean;
  style?: CSSProperties;
}) {
  return (
    <label
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        fontFamily: "var(--font-sans)",
        ...style,
      }}
    >
      {label && (
        <span
          style={{ fontSize: "var(--text-sm)", color: "var(--text-secondary)" }}
        >
          {label}
        </span>
      )}
      <select
        className="ui-select"
        value={value}
        onChange={onChange}
        disabled={disabled}
        aria-label={ariaLabel}
        style={{
          height: compact ? "30px" : "38px",
          borderRadius: "var(--radius-md)",
          border: "1px solid color-mix(in oklch, var(--text-link) 55%, var(--border-default))",
          background: "var(--bg-surface-raised)",
          color: "var(--text-primary)",
          padding: "0 10px",
          fontSize: compact ? "var(--text-sm)" : "var(--text-base)",
          fontFamily: "var(--font-sans)",
          opacity: disabled ? 0.5 : 1,
          width: "100%",
        }}
      >
        {options.map((o) => (
          <option
            key={o.value}
            value={o.value}
            disabled={o.disabled}
            title={o.title}
          >
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

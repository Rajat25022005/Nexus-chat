import { cn } from "../../lib/utils"

type SwitchProps = {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
  id?: string
}

export default function Switch({ checked, onChange, label, disabled = false, id }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      id={id}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex w-8 h-[18px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        checked ? "bg-nexus-primary" : "bg-nexus-border"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform duration-150",
          checked ? "translate-x-[16px]" : "translate-x-[2px]"
        )}
      />
    </button>
  )
}

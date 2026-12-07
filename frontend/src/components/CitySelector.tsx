import { CITIES } from '@shared/data/cities'
import { SelectField } from '@/components/ui/SelectField'

interface CitySelectorProps {
  value: string
  onChange: (id: string) => void
  label?: string
  hideLabel?: boolean
  className?: string
}

export function CitySelector({
  value,
  onChange,
  label = 'Division',
  hideLabel = true,
  className,
}: CitySelectorProps) {
  return (
    <SelectField
      label={label}
      hideLabel={hideLabel}
      className={className}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      options={CITIES.map((c) => ({ value: c.id, label: `${c.name} — ${c.division}` }))}
    />
  )
}

import type { ChangeEvent, ReactNode } from 'react'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select'

type SettingFieldProps = {
  id: string
  label: string
  /** Helper text shown under the field and announced with it. */
  description: ReactNode
  ariaLabel?: string
  value: string
  type?: string
  placeholder?: string
  autoComplete?: string
  inputMode?: 'url' | 'text'
  onChange: (value: string) => void
}

export function SettingField(props: SettingFieldProps) {
  const descriptionId = `${props.id}-description`
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    props.onChange(event.target.value)
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Input
        id={props.id}
        aria-label={props.ariaLabel ?? props.label}
        aria-describedby={descriptionId}
        autoComplete={props.autoComplete}
        inputMode={props.inputMode}
        placeholder={props.placeholder}
        type={props.type}
        value={props.value}
        onChange={handleChange}
      />
      <SettingDescription id={descriptionId}>
        {props.description}
      </SettingDescription>
    </div>
  )
}

export function SettingDescription(props: { id: string; children: ReactNode }) {
  return (
    <p id={props.id} className="text-xs text-muted-foreground">
      {props.children}
    </p>
  )
}

export type SettingOption = { value: string; label: string }

type SettingSelectProps = {
  id: string
  label: string
  description: ReactNode
  options: readonly SettingOption[]
  value: string
  onChange: (value: string) => void
}

export function SettingSelect(props: SettingSelectProps) {
  const labelId = `${props.id}-label`
  const descriptionId = `${props.id}-description`
  const selected = props.options.find((option) => option.value === props.value)
  return (
    <div className="space-y-1">
      <Label id={labelId} htmlFor={props.id}>
        {props.label}
      </Label>
      <Select
        value={props.value}
        onValueChange={(next) => {
          if (next !== null) props.onChange(next)
        }}
      >
        <SelectTrigger
          id={props.id}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          className="h-8 w-full"
        >
          <SelectValue>{selected?.label ?? props.value}</SelectValue>
        </SelectTrigger>
        <SelectContent align="start">
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <SettingDescription id={descriptionId}>
        {props.description}
      </SettingDescription>
    </div>
  )
}

type SettingMultiSelectProps = Omit<
  SettingSelectProps,
  'value' | 'onChange'
> & {
  emptyLabel: string
  value: readonly string[]
  onChange: (value: string[]) => void
}

export function SettingMultiSelect(props: SettingMultiSelectProps) {
  const labelId = `${props.id}-label`
  const descriptionId = `${props.id}-description`
  const labels = props.options
    .filter((option) => props.value.includes(option.value))
    .map((option) => option.label)
  return (
    <div className="space-y-1">
      <Label id={labelId} htmlFor={props.id}>
        {props.label}
      </Label>
      <Select
        multiple
        value={[...props.value]}
        onValueChange={(next) => props.onChange([...(next ?? [])])}
      >
        <SelectTrigger
          id={props.id}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          className="h-8 w-full"
        >
          <SelectValue>
            {labels.length ? labels.join(', ') : props.emptyLabel}
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="start">
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <SettingDescription id={descriptionId}>
        {props.description}
      </SettingDescription>
    </div>
  )
}

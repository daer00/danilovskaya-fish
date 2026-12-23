/** Разделка рыбы: подсказки + свой текст */
export function CutInput({
  value,
  onChange,
  onBlur,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  disabled?: boolean
}) {
  return (
    <>
      <input
        className="cut-input"
        list="fish-cuts"
        aria-label="Разделка"
        placeholder="Разделка: на стейки, на филе или свой вариант"
        maxLength={255}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      />
      <datalist id="fish-cuts">
        <option value="на стейки" />
        <option value="на филе" />
      </datalist>
    </>
  )
}

export function RunTimeoutField({
  value = 300,
  onChange,
}: {
  value?: number;
  onChange: (seconds: number) => void;
}) {
  return (
    <div>
      <label>
        Timeout de la corrida (segundos)
        <input
          type="number"
          min="1"
          step="1"
          required
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      </label>
      <p>
        Tiempo máximo del cálculo, sin contar la cola ni la validación previa.
        Por defecto: 300 segundos (5 minutos).
      </p>
    </div>
  );
}

import type { ModelInfo } from '../api/client';
import { formatInr } from '../utils/format';

interface Props {
  models: ModelInfo[];
  value: string;
  demoMode: boolean;
  disabled?: boolean;
  onChange: (modelId: string) => void;
}

/** Model dropdown: Auto (smart routing) first, unavailable providers
 *  shown but disabled so users can see what configuring a key unlocks.
 *  Prices are the server's labelled per-1M-token estimates. */
export default function ModelPicker({ models, value, demoMode, disabled, onChange }: Props) {
  const selected = models.find((m) => m.id === value);

  return (
    <div className="model-picker">
      <label className="visually-hidden" htmlFor="model-select">
        Model
      </label>
      <select
        id="model-select"
        className="model-select"
        value={value}
        disabled={disabled || models.length === 0}
        onChange={(e) => onChange(e.target.value)}
      >
        {models.length === 0 && <option value="auto">Auto (smart routing)</option>}
        {models.map((model) => (
          <option key={model.id} value={model.id} disabled={!model.available}>
            {model.label}
            {model.rationed ? ' · rationed' : ''}
            {!model.available ? ' · not configured' : ''}
          </option>
        ))}
      </select>
      {demoMode && (
        <span className="demo-badge" title="No provider API keys are configured on the server">
          Demo mode
        </span>
      )}
      {selected && selected.id !== 'auto' && selected.available && (
        <span className="model-price" title="Estimated equivalent paid cost per 1M tokens (input / output)">
          {formatInr(selected.priceInrPer1M.input)} / {formatInr(selected.priceInrPer1M.output)} per 1M
        </span>
      )}
    </div>
  );
}

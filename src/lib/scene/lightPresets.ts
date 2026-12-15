export interface LightPreset { label: string; hour: number | null; night?: true; backdrop: string }

export const LIGHT_PRESETS: LightPreset[] = [
  { label: 'Studio', hour: null, backdrop: '#f3f0ea' },
  { label: 'Morning', hour: 8, backdrop: '#f1efec' },
  { label: 'Midday', hour: 13, backdrop: '#f2f3f2' },
  { label: 'Golden Hour', hour: 19, backdrop: '#f0dfca' },
  { label: 'Night', hour: null, night: true, backdrop: '#171a22' },
];

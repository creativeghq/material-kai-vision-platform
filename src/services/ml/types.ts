export interface MLResult {
  success: boolean;
  data?: unknown;
  error?: string;
  confidence?: number;
  processingTime?: number;
  modelVersion?: string;
  provider?: string;
}

export type DeviceType = 'webgpu' | 'cpu';


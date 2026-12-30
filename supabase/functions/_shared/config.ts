// Shared configuration for PDF Integration Edge Functions
// This file contains common configuration, types, and utilities used across all Edge Functions

import { getTrustedClientIp } from './client-ip.ts';

export interface EdgeFunctionConfig {
  // Service Configuration
  mivaaBaseUrl: string;
  mivaaApiKey?: string;
  pdfProcessingTimeout: number;

  // Rate Limiting
  rateLimits: {
    healthCheck: number;    // requests per minute
    pdfExtract: number;     // requests per minute per user
    batchProcess: number;   // requests per minute per user
  };

  // Processing Limits
  processingLimits: {
    maxBatchSize: number;
    maxConcurrentProcessing: number;
    maxChunkSize: number;
    maxOverlapSize: number;
    maxFileSize: number; // in bytes
  };

  // Database Configuration
  database: {
    connectionTimeout: number;
    queryTimeout: number;
  };
}

export const getConfig = (): EdgeFunctionConfig => {
  return {
    mivaaBaseUrl: Deno.env.get('MIVAA_GATEWAY_URL') || 'https://v1api.materialshub.gr',
    mivaaApiKey: Deno.env.get('MIVAA_API_KEY'),
    pdfProcessingTimeout: parseInt(Deno.env.get('PDF_PROCESSING_TIMEOUT') || '300000', 10), // 5 minutes

    rateLimits: {
      healthCheck: parseInt(Deno.env.get('RATE_LIMIT_HEALTH_CHECK') || '60', 10),
      pdfExtract: parseInt(Deno.env.get('RATE_LIMIT_PDF_EXTRACT') || '10', 10),
      batchProcess: parseInt(Deno.env.get('RATE_LIMIT_BATCH_PROCESS') || '5', 10),
    },

    processingLimits: {
      maxBatchSize: parseInt(Deno.env.get('MAX_BATCH_SIZE') || '100', 10),
      maxConcurrentProcessing: parseInt(Deno.env.get('MAX_CONCURRENT_PROCESSING') || '10', 10),
      maxChunkSize: parseInt(Deno.env.get('MAX_CHUNK_SIZE') || '10000', 10),
      maxOverlapSize: parseInt(Deno.env.get('MAX_OVERLAP_SIZE') || '1000', 10),
      maxFileSize: parseInt(Deno.env.get('MAX_FILE_SIZE') || '104857600', 10), // 100MB
    },

    database: {
      connectionTimeout: parseInt(Deno.env.get('DB_CONNECTION_TIMEOUT') || '10000', 10),
      queryTimeout: parseInt(Deno.env.get('DB_QUERY_TIMEOUT') || '30000', 10),
    },
  };
};

// Common CORS headers
export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-api-key',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

// Common response types
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  statusCode?: number;
}

// Common utility functions
export const Utils = {
  // Generate unique IDs
  generateId: (prefix: string): string => {
    const timestamp = Date.now();
    const random = Math.random().toString(36).substr(2, 9);
    return `${prefix}_${timestamp}_${random}`;
  },

  // Sanitize strings for file names
  sanitizeFileName: (input: string, maxLength: number = 50): string => {
    return input
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .substr(0, maxLength)
      .replace(/^_|_$/g, '');
  },

  /** Trusted client IP. Delegates to the canonical helper — do NOT re-derive one here. */
  getClientIP: (req: Request): string => getTrustedClientIp(req),

  // Create standardized error responses
  createErrorResponse: (
    message: string,
    status: number,
    startTime: number,
    details?: any,
  ): Response => {
    const responseTime = Date.now() - startTime;

    const response: ApiResponse = {
      success: false,
      error: message,
      statusCode: status,
      ...(details && { details }),
    };

    return new Response(
      JSON.stringify(response),
      {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  },

  // Create standardized success responses
  createSuccessResponse: <T>(
    data: T,
    status: number = 200,
    startTime?: number,
  ): Response => {
    const response: ApiResponse<T> = {
      success: true,
      data,
    };

    const headers: Record<string, string> = {
      ...corsHeaders,
      'Content-Type': 'application/json',
    };

    if (startTime) {
      const responseTime = Date.now() - startTime;
      headers['X-Response-Time'] = `${responseTime}ms`;
    }

    return new Response(
      JSON.stringify(response),
      {
        status,
        headers,
      },
    );
  },

  // Validate request body
  validateRequestBody: (body: any, requiredFields: string[]): string | null => {
    if (!body || typeof body !== 'object') {
      return 'Request body must be a valid JSON object';
    }

    for (const field of requiredFields) {
      if (!(field in body) || body[field] === null || body[field] === undefined) {
        return `Missing required field: ${field}`;
      }
    }

    return null;
  },

  // Calculate estimated completion time
  calculateEstimatedCompletion: (documentCount: number, avgProcessingTime: number = 30000): string => {
    const estimatedMs = documentCount * avgProcessingTime;
    const estimatedDate = new Date(Date.now() + estimatedMs);
    return estimatedDate.toISOString();
  },

  // Retry with exponential backoff
  retryWithBackoff: async <T>(
    fn: () => Promise<T>,
    maxRetries: number = 3,
    baseDelay: number = 1000,
  ): Promise<T> => {
    let lastError: Error;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error as Error;

        if (attempt === maxRetries) {
          throw lastError;
        }

        const delay = baseDelay * Math.pow(2, attempt);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    throw lastError!;
  },
};

// Authentication utilities
export class AuthUtils {
  // `checkAuthentication` was REMOVED here (#363 `EE-6`).

}

// Export version information
export const VERSION = '1.0.0';

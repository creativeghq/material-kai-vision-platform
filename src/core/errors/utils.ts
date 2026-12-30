/**
 * Error Handling Utility Functions
 * Common patterns and helpers for error handling across the application
 */

import {
  AppError,
} from './AppError';

export { getErrorMessage } from '@/utils/errorText';

/**
 * Create a standardized error response for API endpoints
 */
export function createErrorResponse(error: unknown) {
  if (error instanceof AppError) {
    return {
      error: {
        code: error.code,
        message: error.getUserFriendlyMessage(),
        correlationId: error.correlationId,
        timestamp: error.timestamp,
      },
    };
  }

  // Fallback for non-AppError instances
  return {
    error: {
      code: 'INTERNAL_ERROR',
      message:
        'An unexpected error occurred. Please try again or contact support.',
      correlationId: `fallback_${Date.now()}`,
      timestamp: new Date().toISOString(),
    },
  };
}

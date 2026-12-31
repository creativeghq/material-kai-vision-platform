const NO_REASON = 'Something failed on our side. Please try again in a moment.';

export function getErrorMessage(error: unknown): string {
  const said = rawMessage(error);
  return /non-2xx status code|^Failed to fetch$/.test(said) ? NO_REASON : said;
}

function rawMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message);
  }
  return 'Unknown error occurred';
}

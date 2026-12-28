import { useLocation, useParams } from 'react-router-dom';

/** `/:id` and `/new` share a route, so without a new key a create form keeps the last record's data. */
export function useRecordFormKey(): string {
  const { id } = useParams<{ id: string }>();
  const { key } = useLocation();
  return id === 'new' ? `new:${key}` : 'record';
}

/**
 * Price Monitoring Types — re-exported from the API client.
 *
 * After the 2026-05-01 consolidation, every monitored product is a
 * `tracked_queries` row. The legacy types (PriceMonitoringProduct,
 * PriceHistory, CompetitorSource) have been replaced by `TrackedQuery` and
 * `RetailerRow` exported from `@/services/priceMonitoringApi`.
 */

export type { TrackedQuery, RetailerRow, MatchKind } from '@/services/priceMonitoringApi';


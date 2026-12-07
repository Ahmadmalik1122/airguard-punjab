/**
 * Typed service-layer errors. Kept in a tiny module so both the API client
 * and the aggregating service can use them without import cycles.
 */

export type ServiceErrorCode = 'unknown-city' | 'no-data' | 'rate-limit'

export interface ServiceError extends Error {
  code: ServiceErrorCode
}

export function serviceError(code: ServiceErrorCode, message: string): ServiceError {
  const err = new Error(message) as ServiceError
  err.code = code
  return err
}

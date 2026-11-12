/**
 * PII redaction for log lines and stored error messages.
 *
 * Provider errors (Brevo 400 bodies, SMTP-style responses, network errors) can
 * echo the recipient address. Error messages are persisted to
 * `email_notifications.error_message` and printed to the process log, so both
 * paths must be scrubbed before they leave memory. API keys never appear in
 * provider messages, but the same helper keeps the rule explicit.
 */

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

/** Replaces every email address in `input` with a fixed placeholder. */
export function redactEmails(input: string): string {
  return input.replace(EMAIL_PATTERN, '[redacted-email]')
}

/** Extracts a bounded, email-redacted message from an unknown thrown value. */
export function redactError(error: unknown, maxLength = 300): string {
  const message = error instanceof Error ? error.message : 'unknown error'
  return redactEmails(message).slice(0, maxLength)
}

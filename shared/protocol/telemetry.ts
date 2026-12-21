/**
 * Anonymous usage telemetry (TELEMETRY.md): GET /api/telemetry and the answer
 * of its POSTs, for Settings → Privacy.
 */
export type TelemetryState = {
  /** The user's switch (Settings → Privacy, `junior telemetry on|off`). */
  enabled: boolean
  /** Events actually go out: on, and nothing below stops it. */
  sending: boolean
  /**
   * Why nothing is sent although it may be on: env (JUNIOR_TELEMETRY=0 or
   * DO_NOT_TRACK=1), ci, dev (a source checkout), no-key (a build without a
   * project key), user (switched off).
   */
  reason: 'env' | 'ci' | 'dev' | 'no-key' | 'user' | null
  /** The random id events are sent under; not tied to the account or the Mac. */
  installId: string
  /** The local log of every event sent. */
  log: string
  /** TELEMETRY.md: the full list of what is sent. */
  doc: string
}

export type TelemetryResponse = { ok: true; state: TelemetryState; recent?: string[] } | { ok: false; error: string }

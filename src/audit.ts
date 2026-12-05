import type { AuditEvent } from './types.js';

/** Append-only audit trail. Every run writes one JSONL file under runs/<ts>/. */
export class AuditLog {
  private events: AuditEvent[] = [];

  record(runId: string, stage: string, event: string, detail: string): void {
    this.events.push({ ts: new Date().toISOString(), runId, stage, event, detail });
  }

  get all(): AuditEvent[] {
    return this.events;
  }
}

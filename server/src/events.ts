export type EventType = 'task.updated' | 'task.proposed' | 'meeting.ready' | 'lease.updated' | 'coworker.updated' | 'coworker.artifact';

export interface ServerEvent {
  type: EventType;
  orgId: string;
  /** Users allowed to receive it; the bus never sends outside this list. */
  audience: string[];
  data: unknown;
}

export interface Subscriber {
  userId: string;
  orgId: string;
  tokenId: string | null;
  /** Only events whose type is in this set are delivered (PAT scope filter). */
  accepts: (type: EventType) => boolean;
  send: (event: ServerEvent) => void;
  close: () => void;
}

/** In-process fan-out for /v1/events. One server instance; see README for multi-instance notes. */
export class EventBus {
  private subs = new Set<Subscriber>();

  subscribe(sub: Subscriber): () => void {
    this.subs.add(sub);
    return () => this.subs.delete(sub);
  }

  publish(event: ServerEvent): number {
    const audience = new Set(event.audience);
    let delivered = 0;
    for (const s of this.subs) {
      if (s.orgId === event.orgId && audience.has(s.userId) && s.accepts(event.type)) {
        s.send(event);
        delivered++;
      }
    }
    return delivered;
  }

  /** Closes matching streams at once (token revoked, member removed). Returns how many closed. */
  disconnect(match: { tokenId?: string; userId?: string; orgId?: string }): number {
    let closed = 0;
    for (const s of [...this.subs]) {
      if (match.tokenId !== undefined && s.tokenId !== match.tokenId) continue;
      if (match.userId !== undefined && s.userId !== match.userId) continue;
      if (match.orgId !== undefined && s.orgId !== match.orgId) continue;
      this.subs.delete(s);
      s.close();
      closed++;
    }
    return closed;
  }

  get size() {
    return this.subs.size;
  }
}

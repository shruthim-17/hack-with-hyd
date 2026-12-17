import { EventEmitter } from 'node:events';
import type { DomainEventName } from '@phoenix/shared';

/**
 * In-process domain event bus (spec §3.2). Engines emit typed domain events; the orchestrator
 * subscribes. Handlers run async and never crash the emitter.
 */
export class DomainBus {
  private readonly ee = new EventEmitter({ captureRejections: false });

  constructor(private readonly onError: (event: string, err: unknown) => void = () => undefined) {
    this.ee.setMaxListeners(50);
  }

  emit(name: DomainEventName | string, payload: unknown): void {
    this.ee.emit(name, payload);
  }

  on(name: DomainEventName | string, handler: (payload: unknown) => unknown): void {
    this.ee.on(name, (payload: unknown) => {
      try {
        const r = handler(payload);
        if (r instanceof Promise) r.catch((err: unknown) => this.onError(name, err));
      } catch (err) {
        this.onError(name, err);
      }
    });
  }
}

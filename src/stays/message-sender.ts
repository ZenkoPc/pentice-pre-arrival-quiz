import { Injectable, Logger } from '@nestjs/common';

export interface GuestMessage {
  /** The same for every try of one message, so a provider can drop a repeat. */
  idempotencyKey: string;
  guestRef: string;
  reservationRef: string;
  text: string;
}

/** Delivers a message to a guest; rejects when the delivery fails. */
export abstract class MessageSender {
  abstract send(message: GuestMessage): Promise<void>;
}

/** Stub: logs the message instead of sending an SMS. */
@Injectable()
export class LogMessageSender extends MessageSender {
  private readonly logger = new Logger(LogMessageSender.name);

  send(message: GuestMessage): Promise<void> {
    // JSON escapes line breaks, so a reference cannot forge a log line.
    this.logger.log(`SMS stub: ${JSON.stringify(message)}`);
    return Promise.resolve();
  }
}

import {
  MessageSender,
  type GuestMessage,
} from '../../src/stays/message-sender.js';

/** Records what was sent, or rejects while `failWith` is set. */
export class FakeMessageSender extends MessageSender {
  sent: GuestMessage[] = [];
  tries = 0;
  failWith: string | null = null;

  send(message: GuestMessage): Promise<void> {
    this.tries++;
    if (this.failWith) return Promise.reject(new Error(this.failWith));
    this.sent.push(message);
    return Promise.resolve();
  }
}

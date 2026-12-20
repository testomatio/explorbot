import { expect, test } from 'bun:test';
import { Conversation } from '../../src/ai/conversation.ts';
import { Remote } from '../../src/remote.ts';
import { fc, label, word } from './generators.ts';

test('tag budgets preserve surrounding text and cleanup protects the prefix and newest messages', () => {
  fc.assert(
    fc.property(fc.array(word, { minLength: 2, maxLength: 15 }), fc.nat(12), fc.nat(5), (texts, limit, keep) => {
      const conversation = new Conversation();
      conversation.autoTrimTag('page', limit);
      for (const text of texts) conversation.addUserText(`before<page>${text}</page>after`);
      conversation.protectPrefix(1);
      conversation.cleanupTag('page', 'removed', keep);
      texts.forEach((text, i) => {
        let body = text.slice(0, limit);
        if (i > 0 && i < texts.length - keep) body = 'removed';
        expect(conversation.messages[i].content).toBe(`before<page>${body}</page>after`);
      });
    })
  );
});

test('compaction keeps tool calls paired and recent results intact', () => {
  fc.assert(
    fc.property(fc.array(label, { minLength: 1, maxLength: 12 }), fc.nat(6), (names, keep) => {
      const conversation = new Conversation();
      names.forEach((name, i) => {
        const toolCallId = `call${i}`;
        const toolName = 'click';
        conversation.messages.push({ role: 'assistant', content: [{ type: 'tool-call', toolName, toolCallId, input: { name } }] });
        conversation.messages.push({ role: 'tool', content: [{ type: 'tool-result', toolName, toolCallId, output: { type: 'json', value: { success: true, pageDiff: { htmlParts: [name] } } } }] });
      });
      conversation.compactToolResults(keep);
      const results = conversation.getToolExecutions();
      expect(results.map((r) => r.input.name)).toEqual(names);
      results.forEach(({ output }, i) => {
        if (i < names.length - keep) {
          expect(output.pageDiff.htmlParts).toBeUndefined();
          return;
        }
        expect(output.pageDiff.htmlParts).toEqual([names[i]]);
      });
    })
  );
});

test('socket disconnects and reconnects deliver buffered frames once in order', () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(label, fc.boolean()), { minLength: 1, maxLength: 60 }), (commands) => {
      const remote = offlineRemote();
      const sent: string[] = [];
      const expected: string[] = [];
      const socket = { readyState: WebSocket.OPEN, send: (raw: string) => sent.push(JSON.parse(raw).value) } as unknown as WebSocket;
      for (const cmd of commands) {
        if (typeof cmd === 'string') {
          remote.send('event', { value: cmd });
          expected.push(cmd);
          continue;
        }
        remote.socket = null;
        if (cmd) {
          remote.socket = socket;
          remote.drain();
          expect(sent).toEqual(expected);
        }
      }
      remote.socket = socket;
      remote.drain();
      expect(sent).toEqual(expected);
    })
  );
});

test('offline queue keeps the latest thousand frames and caps log content', () => {
  fc.assert(
    fc.property(fc.nat(200), fc.integer({ min: 7998, max: 8100 }), (extra, size) => {
      const remote = offlineRemote();
      for (let i = 0; i < 1000 + extra; i++) remote.send('state', { i });
      remote.write({ type: 'html', content: 'hidden' });
      remote.write({ type: 'info', content: 'x'.repeat(size) });
      const frames = remote.queue;
      expect(frames).toHaveLength(1000);
      expect(frames[0].i).toBe(extra + 1);
      let expected = 'x'.repeat(Math.min(size, 8000));
      if (size > 8000) expected += `… (${size} chars)`;
      expect(frames.at(-1)?.content).toBe(expected);
    })
  );
});

function offlineRemote() {
  const remote = new Remote() as any;
  remote.url = 'ws://example.invalid';
  return remote;
}

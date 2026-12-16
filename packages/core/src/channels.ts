import { randomUUID } from 'node:crypto';
import type { Agent, Channel, ChannelAuthor, ChannelDeliveryStatus, ChannelMessage, ChannelNotice, ID } from '@agent-hq/protocol';
import type { Db } from './db.ts';
import type { Store } from './store.ts';

// Floor channels on the host. A channel per floor is a small JSON entity;
// messages have a table of their own. A message that prompts agents carries
// one delivery per agent, and the deliveries still queued or working are the
// agents' lines (see Orchestrator.drainChannels), so they survive a restart.

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS channel_messages (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    open INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS channel_messages_channel ON channel_messages (channel_id);
  CREATE INDEX IF NOT EXISTS channel_messages_open ON channel_messages (open) WHERE open = 1;`;

/** What the snapshot carries per channel. */
const RECENT = 100;
export const MAX_MESSAGE = 4000;

/** A message is open while any agent still owes it a reply. */
const isOpen = (m: ChannelMessage) => m.deliveries.some((d) => d.status === 'queued' || d.status === 'working');

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The agents a message addresses with `@Name` (names may contain spaces and
 * are matched ignoring case), and the `@words` that name nobody.
 */
export function parseMentions(text: string, agents: Agent[]): { agents: Agent[]; unknown: string[] } {
  const taken: Array<[number, number]> = [];
  const found: Agent[] = [];
  for (const agent of agents) {
    const re = new RegExp(`(?<![\\w@])@${escapeRegex(agent.name)}(?![\\w-])`, 'giu');
    for (const m of text.matchAll(re)) {
      taken.push([m.index, m.index + m[0].length]);
      if (!found.includes(agent)) found.push(agent);
    }
  }
  const unknown: string[] = [];
  for (const m of text.matchAll(/(?<![\w@])@([\p{L}\p{N}_-]+)/gu)) {
    if (taken.some(([from, to]) => m.index >= from && m.index < to) || unknown.includes(m[1])) continue;
    unknown.push(m[1]);
  }
  return { agents: found, unknown };
}

export class Channels {
  private readonly db: Db;
  private readonly store: Store;
  private readonly channels = new Map<ID, Channel>();
  /** Messages with a queued or working delivery, oldest first. */
  private readonly open = new Map<ID, ChannelMessage>();

  constructor(db: Db, store: Store) {
    this.db = db;
    this.store = store;
    db.sql.exec(SCHEMA);
    for (const c of db.loadEntities<Channel>('channel')) this.channels.set(c.id, c);
    for (const row of db.sql.prepare('SELECT data FROM channel_messages WHERE open = 1 ORDER BY rowid').all()) {
      const m = JSON.parse(String((row as { data: string }).data)) as ChannelMessage;
      this.open.set(m.id, m);
    }
    for (const floor of store.all('floor')) this.ensure(floor.id);
    store.on('event', (e) => {
      if (e.type === 'floor') this.ensure(e.floor.id);
      else if (e.type === 'floor_removed') this.removeFloor(e.id);
    });
  }

  all(): Channel[] {
    return [...this.channels.values()];
  }

  /** The channel of a floor; floors get theirs when they are created. */
  ofFloor(floorId: ID): Channel {
    const channel = this.all().find((c) => c.floorId === floorId);
    if (!channel) throw new Error('This floor has no channel');
    return channel;
  }

  require(id: ID): Channel {
    const channel = this.channels.get(id);
    if (!channel) throw new Error('Channel not found');
    return channel;
  }

  /** The latest messages of every channel, oldest first. */
  recent(): ChannelMessage[] {
    const rows = this.db.sql.prepare(
      `SELECT data FROM channel_messages m WHERE rowid IN
         (SELECT rowid FROM channel_messages WHERE channel_id = m.channel_id ORDER BY rowid DESC LIMIT ?)
       ORDER BY rowid`,
    ).all(RECENT);
    return rows.map((r) => JSON.parse(String((r as { data: string }).data)) as ChannelMessage);
  }

  get(id: ID): ChannelMessage | undefined {
    const row = this.db.sql.prepare('SELECT data FROM channel_messages WHERE id = ?').get(id) as { data: string } | undefined;
    return row && (JSON.parse(row.data) as ChannelMessage);
  }

  post(input: { channelId: ID; author: ChannelAuthor; body: string; notice?: ChannelNotice; prompts?: ID[]; inReplyTo?: ID }): ChannelMessage {
    this.require(input.channelId);
    const message: ChannelMessage = {
      id: randomUUID(),
      channelId: input.channelId,
      author: input.author,
      body: input.body,
      notice: input.notice ?? null,
      deliveries: (input.prompts ?? []).map((agentId) => ({ agentId, status: 'queued' })),
      inReplyTo: input.inReplyTo ?? null,
      createdAt: Date.now(),
    };
    this.db.sql.prepare('INSERT INTO channel_messages (id, channel_id, open, data) VALUES (?, ?, ?, ?)')
      .run(message.id, message.channelId, isOpen(message) ? 1 : 0, JSON.stringify(message));
    if (isOpen(message)) this.open.set(message.id, message);
    this.store.broadcast({ type: 'channel_message', message });
    return message;
  }

  /** Moves one agent's prompt along (queued, working, done, failed). */
  setDelivery(messageId: ID, agentId: ID, status: ChannelDeliveryStatus) {
    const before = this.open.get(messageId);
    if (!before) return;
    const message: ChannelMessage = { ...before, deliveries: before.deliveries.map((d) => (d.agentId === agentId ? { ...d, status } : d)) };
    this.db.sql.prepare('UPDATE channel_messages SET open = ?, data = ? WHERE id = ?').run(isOpen(message) ? 1 : 0, JSON.stringify(message), message.id);
    if (isOpen(message)) this.open.set(message.id, message);
    else this.open.delete(message.id);
    this.store.broadcast({ type: 'channel_message', message });
  }

  /** Messages waiting for an agent, oldest first: its line. */
  line(agentId: ID): ChannelMessage[] {
    return [...this.open.values()].filter((m) => m.deliveries.some((d) => d.agentId === agentId && d.status === 'queued'));
  }

  /** Every prompt in this status, with its agent: the work in flight. */
  deliveries(status: ChannelDeliveryStatus): Array<{ message: ChannelMessage; agentId: ID }> {
    return [...this.open.values()].flatMap((message) => message.deliveries.filter((d) => d.status === status).map((d) => ({ message, agentId: d.agentId })));
  }

  private ensure(floorId: ID) {
    if (this.all().some((c) => c.floorId === floorId)) return;
    const channel: Channel = { id: randomUUID(), floorId, name: 'launch', createdAt: Date.now() };
    this.channels.set(channel.id, channel);
    this.db.putEntity('channel', channel.id, channel);
    this.store.broadcast({ type: 'channel', channel });
  }

  private removeFloor(floorId: ID) {
    const channel = this.all().find((c) => c.floorId === floorId);
    if (!channel) return;
    this.channels.delete(channel.id);
    this.db.deleteEntity('channel', channel.id);
    this.db.sql.prepare('DELETE FROM channel_messages WHERE channel_id = ?').run(channel.id);
    for (const [id, m] of this.open) if (m.channelId === channel.id) this.open.delete(id);
    this.store.broadcast({ type: 'channel_removed', id: channel.id });
  }
}

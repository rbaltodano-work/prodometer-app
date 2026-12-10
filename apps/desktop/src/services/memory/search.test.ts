// The cases a search must get right. The Rust core's search, when it is written, has to
// pass the same ones before the desktop build can offer search.

import { describe, expect, it } from 'vitest';
import { MemoryClient, memoryStore } from './memoryClient';
import { excerpt, matchScore } from './search';

async function setup() {
  const client = new MemoryClient({ store: memoryStore(), now: () => Date.UTC(2026, 11, 10, 9, 0, 0) });
  const { project: atlas } = await client.createProject({ name: 'Parcel Atlas', key: 'ATLAS', description: 'Maps of county parcels' });
  const { project: lab } = await client.createProject({ name: 'Home lab', key: 'LAB' });
  const filter = await client.createTask({ projectId: atlas.id, title: 'Add county filter', description: 'Filter the parcel list by county and by owner.' });
  const export_ = await client.createTask({ projectId: atlas.id, title: 'Export parcels', description: 'Write a CSV of the visible parcels, including the county column.' });
  const backup = await client.createTask({ projectId: lab.id, title: 'Back up the router' });
  await client.createCommunication({ projectId: atlas.id, channel: 'email', counterpart: 'Field office', subject: 'Request for owner names', body: 'Could the export include owner names?' });
  await client.createCommunication({ channel: 'in_person', subject: 'Lunch order', body: 'Not filed under a project.' });
  await client.createContextRecord({ projectId: atlas.id, category: 'persistent', title: 'Conventions', body: 'County codes are three digits, zero padded.' });
  return { client, atlas, lab, filter, export_, backup };
}

describe('search', () => {
  it('finds nothing for empty text', async () => {
    const { client } = await setup();
    expect(await client.search('')).toEqual([]);
    expect(await client.search('   ')).toEqual([]);
  });

  it('puts an exact task number first, case ignored', async () => {
    const { client, filter } = await setup();
    const [first] = await client.search('atlas-1');
    expect(first).toMatchObject({ kind: 'task', id: filter.id, displayId: 'ATLAS-1', projectName: 'Parcel Atlas' });
  });

  it('finds a project by its key and names its kind', async () => {
    const { client, atlas } = await setup();
    const [first] = await client.search('ATLAS');
    expect(first).toMatchObject({ kind: 'project', id: atlas.id, displayId: 'ATLAS', projectId: atlas.id });
  });

  it('requires every word, in any order, anywhere in the text', async () => {
    const { client, filter } = await setup();
    const results = await client.search('owner county');
    expect(results.map((r) => r.id)).toEqual([filter.id]);
  });

  it('ranks a title match above a match only in the body', async () => {
    const { client, filter, export_ } = await setup();
    const results = await client.search('county');
    const order = results.map((r) => r.id);
    expect(order.indexOf(filter.id)).toBeLessThan(order.indexOf(export_.id));
    // The project matched in its description, the context record in its body; all are found.
    expect(results.map((r) => r.kind).sort()).toEqual(['context', 'project', 'task', 'task']);
  });

  it('finds communications, with or without a project, and context records', async () => {
    const { client, atlas } = await setup();
    expect(await client.search('owner names')).toEqual([
      expect.objectContaining({ kind: 'communication', projectId: atlas.id, projectName: 'Parcel Atlas', title: 'Request for owner names' }),
    ]);
    expect(await client.search('lunch')).toEqual([expect.objectContaining({ kind: 'communication', projectId: null, projectName: null })]);
    expect(await client.search('zero padded')).toEqual([expect.objectContaining({ kind: 'context', title: 'Conventions', excerpt: 'County codes are three digits, zero padded.' })]);
  });

  it('keeps to the active workspace', async () => {
    const { client } = await setup();
    const other = await client.createWorkspace('Other');
    await client.switchWorkspace(other.id);
    expect(await client.search('county')).toEqual([]);
  });

  it('stops at the limit', async () => {
    const { client } = await setup();
    expect(await client.search('a', 2)).toHaveLength(2);
  });
});

describe('matching', () => {
  it('scores identifier, title start, title, title words and body in that order', () => {
    const item = { title: 'Add county filter', displayId: 'ATLAS-1', other: ['By owner'] };
    const scores = ['atlas-1', 'add county', 'county filter', 'filter add', 'owner'].map((q) => matchScore(q, item));
    expect(scores).toEqual([...scores].sort((a, b) => (b ?? 0) - (a ?? 0)));
    expect(new Set(scores).size).toBe(5);
    expect(matchScore('missing', item)).toBeNull();
  });

  it('shows the text around a word found outside the title, on one line', () => {
    const body = `${'x'.repeat(100)} the county\ncolumn ${'y'.repeat(200)}`;
    const text = excerpt('export county', { title: 'Export parcels', other: [body] });
    expect(text.startsWith('…')).toBe(true);
    expect(text.endsWith('…')).toBe(true);
    expect(text).toContain('the county column');
    expect(text).not.toContain('\n');
  });

  it('shows the start of the text when the title holds every word', () => {
    expect(excerpt('export', { title: 'Export parcels', other: ['', 'Write a CSV.'] })).toBe('Write a CSV.');
  });
});

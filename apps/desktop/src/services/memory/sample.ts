// A sample workspace for looking around. Every name, figure and event here is invented.
//
// It is built through the same public operations the interface uses, plus the `dev`
// helpers that stand in for agents. It always goes into its own workspace, so it never
// mixes with real data and can be archived when no longer wanted.

import type { Id } from '../../domain/types';
import { ProdometerError } from '../client';
import type { MemoryClient } from './memoryClient';
import { dateFromDays, daysSinceEpoch, localDate } from './rules';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Lets the sample back-date what it creates, so the timeline does not all read "just now". */
export interface SampleClock {
  /** Makes the backend's clock read this many milliseconds in the past. Zero restores it. */
  setOffset(millis: number): void;
}

export async function loadSample(client: MemoryClient, clock: SampleClock): Promise<Id> {
  const today = daysSinceEpoch(localDate(Date.now()));
  const day = (offset: number) => dateFromDays(today + offset);
  const year = localDate(Date.now()).slice(0, 4);

  let workspace = null;
  for (let attempt = 1; workspace === null; attempt++) {
    try {
      workspace = await client.createWorkspace(attempt === 1 ? 'Sample' : `Sample ${attempt}`);
    } catch (error) {
      if (!(error instanceof ProdometerError) || error.code !== 'conflict' || attempt > 20) throw error;
    }
  }
  await client.switchWorkspace(workspace.id);

  try {
    // ---- Parcel Atlas: several repositories, agents at work ------------------
    clock.setOffset(21 * DAY);
    const atlas = (
      await client.createProject({
        name: 'Parcel Atlas', key: 'ATLAS', status: 'active', priority: 'high',
        description: 'Map and manage land-rights records',
        businessPurpose: 'Replace the spreadsheet and shared-drive process for tracking easements and parcel agreements.',
        startDate: day(-60), targetDate: day(75), progressMethod: 'milestones',
      })
    ).project;
    const atlasWeb = await client.addRepository(atlas.id, { name: 'atlas-web', role: 'Frontend', localPath: 'C:/work/atlas-web' });
    const atlasApi = await client.addRepository(atlas.id, { name: 'atlas-api', role: 'Backend', localPath: 'C:/work/atlas-api' });
    await client.addRepository(atlas.id, { name: 'atlas-import', role: 'Data import', remoteUrl: 'https://git.example.invalid/maps/atlas-import.git' });

    const mSearch = await client.addMilestone(atlas.id, { title: 'Parcel search', weight: 2, targetDate: day(-20) });
    const mViewer = await client.addMilestone(atlas.id, { title: 'Map viewer', weight: 2, targetDate: day(-6) });
    const mImport = await client.addMilestone(atlas.id, { title: 'County import', weight: 3, targetDate: day(7) });
    await client.addMilestone(atlas.id, { title: 'Agreement tracking', weight: 2, targetDate: day(40) });
    await client.addMilestone(atlas.id, { title: 'Pilot with records team', weight: 1, targetDate: day(70) });
    clock.setOffset(19 * DAY);
    await client.setMilestoneCompleted(mSearch.id, true);
    clock.setOffset(6 * DAY);
    await client.setMilestoneCompleted(mViewer.id, true);

    clock.setOffset(5 * DAY);
    const conventions = await client.createContextRecord({
      projectId: atlas.id, category: 'persistent', kind: 'conventions', title: 'Conventions',
      body: 'Coordinates are stored as WGS 84.\nAll API responses use camelCase.\nEvery import writes a validation report.',
    });
    await client.createContextRecord({
      projectId: atlas.id, category: 'working', kind: 'handoff', title: 'Current focus',
      body: 'County import is the active milestone. Boundary snapping is in review; the validation report is next.',
    });
    await client.createContextRecord({
      projectId: atlas.id, category: 'historical', kind: 'decision', title: 'Decision: vector tiles over raster',
      body: 'Vector tiles were chosen so parcel styling can change without re-rendering the base map.',
    });

    const done1 = await client.createTask({ projectId: atlas.id, title: 'Parcel search by owner name', milestoneId: mSearch.id, repositoryId: atlasApi.id });
    await client.moveTask(done1.id, { status: 'done' });
    const done2 = await client.createTask({ projectId: atlas.id, title: 'Layer toggle panel', milestoneId: mViewer.id, repositoryId: atlasWeb.id });
    await client.moveTask(done2.id, { status: 'done' });

    clock.setOffset(3 * DAY);
    const snapping = await client.createTask({
      projectId: atlas.id, title: 'Parcel boundary snapping on import', status: 'todo', priority: 'high', milestoneId: mImport.id, repositoryId: atlasApi.id,
      description: 'Imported boundaries that fall within tolerance of an existing vertex should snap to it.',
      acceptanceCriteria: 'Snapping tolerance is configurable.\nSelf-intersecting parcels are reported, not silently fixed.',
    });
    await client.addChecklistItem(snapping.id, 'Tolerance setting');
    await client.addChecklistItem(snapping.id, 'Unit tests for shared vertices');
    const report = await client.createTask({
      projectId: atlas.id, title: 'County import: validation report', status: 'todo', priority: 'urgent', dueDate: day(3), milestoneId: mImport.id, repositoryId: atlasApi.id,
      description: 'Summarise rejected rows by reason after each import run.',
    });
    const settings = await client.createTask({ projectId: atlas.id, title: 'Settings: layer visibility defaults', status: 'todo', priority: 'high', repositoryId: atlasWeb.id });
    const legend = await client.createTask({ projectId: atlas.id, title: 'Map legend for agreement types', status: 'todo', repositoryId: atlasWeb.id });
    await client.createTask({ projectId: atlas.id, title: 'Export selected parcels to CSV', priority: 'low' });
    const agreements = await client.createTask({ projectId: atlas.id, title: 'Agreement expiry reminders', priority: 'medium' });
    await client.addDependency(agreements.id, report.id);

    const mapAgent = client.dev.registerSession({ projectId: atlas.id, agentName: 'map-agent', repositoryId: atlasApi.id, scopes: ['src/import'], intendedScope: 'Import pipeline' });
    client.dev.claimTask(snapping.id, mapAgent);
    clock.setOffset(5 * HOUR);
    client.dev.reportProgress(snapping.id, mapAgent, 'Tolerance setting added; shared-vertex cases pass.');
    client.dev.recordEvent({ eventType: 'git.commits', source: 'integration', actorLabel: 'Git', projectId: atlas.id, description: '3 commits on main in atlas-api (sample event; Git is not connected in the browser preview)' });
    clock.setOffset(4 * MINUTE);
    client.dev.submitForReview(snapping.id, mapAgent, 'Snapping implemented with a configurable tolerance. 14 unit tests pass. Self-intersecting parcels are listed in the report.');

    clock.setOffset(HOUR);
    const backendAgent = client.dev.registerSession({ projectId: atlas.id, agentName: 'backend-agent', repositoryId: atlasApi.id, scopes: ['src/import/report', 'src/api'], intendedScope: 'Validation report' });
    client.dev.claimTask(report.id, backendAgent);
    client.dev.propose({
      projectId: atlas.id, sessionId: backendAgent, target: { kind: 'record', recordId: conventions.id, title: conventions.title },
      proposedContent: 'Coordinates are stored as WGS 84.\nAll API responses use camelCase.\nEvery import writes a validation report.\nValidation reports are kept for 90 days.',
      rationale: 'The report task needs a retention rule; none is written down.',
    });
    clock.setOffset(MINUTE);
    client.dev.reportProgress(report.id, backendAgent, 'Report schema drafted; grouping rejected rows by reason.');

    // This one claimed a task and then went quiet, so it shows as stale.
    clock.setOffset(3 * HOUR);
    const settingsAgent = client.dev.registerSession({ projectId: atlas.id, agentName: 'settings-agent', repositoryId: atlasWeb.id, scopes: ['src/settings'] });
    client.dev.claimTask(settings.id, settingsAgent);
    void legend;

    clock.setOffset(2 * DAY);
    await client.createValueEntry({
      projectId: atlas.id, category: 'vendor_quote', certainty: 'projected', label: 'Commercial land-records system, first year', amountMinor: 26_200_000,
      source: 'Vendor quotation (sample)', periodStart: `${year}-01-01`,
    });
    await client.createValueEntry({
      projectId: atlas.id, category: 'cost_avoidance', certainty: 'projected', label: 'Licence not purchased', amountMinor: 500_000, cadence: 'monthly',
      periodStart: `${year}-07-01`, assumptions: 'Assumes the pilot replaces the vendor evaluation.',
    });
    await client.createValueEntry({
      projectId: atlas.id, category: 'savings', certainty: 'verified', label: 'Outsourced digitising no longer needed', amountMinor: 1_200_000,
      periodStart: `${year}-03-01`, evidence: 'Purchase order closed; confirmed by records supervisor (sample).',
    });
    await client.createValueEntry({ projectId: atlas.id, category: 'actual_internal_expense', certainty: 'verified', label: 'Map tile hosting', amountMinor: 500_000, periodStart: `${year}-02-01`, evidence: 'Invoices (sample).' });
    await client.createValueEntry({
      projectId: atlas.id, category: 'implementation_cost', certainty: 'projected', label: 'Build and pilot, internal staff time', amountMinor: 9_000_000,
      periodStart: `${year}-01-01`, assumptions: 'Two developers for three months at the internal rate (sample).',
    });
    await client.createValueEntry({
      projectId: atlas.id, category: 'internal_maintenance_cost', certainty: 'projected', label: 'Upkeep after go-live', amountMinor: 150_000, cadence: 'monthly',
      periodStart: `${year}-07-01`, assumptions: 'About a day a month of developer time (sample).',
    });
    await client.createValueEntry({
      projectId: atlas.id, category: 'recurring_vendor_cost', certainty: 'projected', label: 'Commercial system support and hosting', amountMinor: 4_800_000, cadence: 'annual',
      escalationBps: 300, periodStart: `${Number(year) + 1}-01-01`, source: 'Vendor quotation (sample)',
    });
    await client.createValueEntry({ projectId: atlas.id, category: 'hours_saved', certainty: 'projected', label: 'Parcel lookups by records staff', hoursHundredths: 4_000, cadence: 'monthly', periodStart: `${year}-06-01`, assumptions: '10 lookups a day at 12 minutes saved each.' });

    // ---- Outage Desk: manual progress, one blocker ---------------------------
    clock.setOffset(12 * DAY);
    const desk = (
      await client.createProject({
        name: 'Outage Desk', key: 'DESK', status: 'active', priority: 'high', description: 'Dispatcher view of open incidents',
        businessPurpose: 'Give night-shift dispatchers one screen instead of three.', progressMethod: 'manual', manualProgressPct: 70, targetDate: day(31),
      })
    ).project;
    const deskRepo = await client.addRepository(desk.id, { name: 'outage-desk', role: 'Application', localPath: 'C:/work/outage-desk' });
    await client.addMilestone(desk.id, { title: 'Pilot with night shift', targetDate: day(31) });
    const feed = await client.createTask({
      projectId: desk.id, title: 'Incident feed authentication', status: 'todo', priority: 'high', dueDate: day(-2), repositoryId: deskRepo.id,
      description: 'Connect to the incident feed with a service account instead of a personal login.',
    });
    await client.createTask({ projectId: desk.id, title: 'Sort incidents by customers affected', status: 'in_progress', dueDate: day(6) });
    await client.createTask({ projectId: desk.id, title: 'Shift handover note', status: 'todo' });
    // Here building costs more than the bought option, so the Overview shows the other case.
    await client.createValueEntry({ projectId: desk.id, category: 'implementation_cost', certainty: 'verified', label: 'Prototype, internal staff time', amountMinor: 2_400_000, periodStart: `${year}-03-01`, evidence: 'Timesheets (sample).' });
    await client.createValueEntry({ projectId: desk.id, category: 'implementation_cost', certainty: 'projected', label: 'Finish and roll out', amountMinor: 1_800_000, periodStart: `${year}-09-01`, assumptions: 'One developer for six weeks (sample).' });
    await client.createValueEntry({ projectId: desk.id, category: 'recurring_vendor_cost', certainty: 'projected', label: 'Hosted incident board subscription', amountMinor: 250_000, cadence: 'monthly', periodStart: `${year}-01-01`, source: 'Published price list (sample)' });
    clock.setOffset(26 * HOUR);
    const feedAgent = client.dev.registerSession({ projectId: desk.id, agentName: 'feed-agent', repositoryId: deskRepo.id, scopes: ['src/feed'] });
    client.dev.claimTask(feed.id, feedAgent);
    clock.setOffset(9 * MINUTE);
    client.dev.reportBlocker(feed.id, feedAgent, 'Service account request not yet granted.');

    // ---- Meter Ledger: planning, no repository -------------------------------
    clock.setOffset(4 * DAY);
    const meter = (
      await client.createProject({ name: 'Meter Ledger', key: 'METER', status: 'planning', priority: 'medium', description: 'Reconcile meter reads against billing' })
    ).project;
    await client.createTask({ projectId: meter.id, title: 'List the report formats in use' });
    await client.createTask({ projectId: meter.id, title: 'Agree what counts as a mismatch' });
    await client.createTask({ projectId: meter.id, title: 'Find an owner for the billing extract' });

    // ---- Crew Board: maintenance, progress from tasks ------------------------
    clock.setOffset(30 * DAY);
    const crew = (
      await client.createProject({ name: 'Crew Board', key: 'CREW', status: 'maintenance', priority: 'low', description: 'Weekly crew scheduling', progressMethod: 'tasks' })
    ).project;
    await client.addRepository(crew.id, { name: 'crew-board', role: 'Application', localPath: 'C:/work/crew-board' });
    for (const title of ['Weekly grid', 'Swap requests', 'Print view', 'Crew colours', 'Overtime flag']) {
      const task = await client.createTask({ projectId: crew.id, title });
      await client.moveTask(task.id, { status: 'done' });
    }
    clock.setOffset(6 * DAY);
    const holiday = await client.createTask({ projectId: crew.id, title: 'Holiday schedule template', status: 'in_progress', dueDate: day(12) });
    await client.assignTaskToMe(holiday.id);
    await client.moveTask(holiday.id, { status: 'in_review' });
    await client.createTask({ projectId: crew.id, title: 'Rename "Team" to "Crew" in exports', priority: 'low' });

    // ---- Requests captured away from the keyboard ----------------------------
    clock.setOffset(18 * HOUR);
    await client.createCommunication({
      projectId: atlas.id, channel: 'in_person', counterpart: 'Records supervisor', subject: 'Filter the map by county',
      body: 'Asked in the hallway whether the map could be limited to one county at a time.', isRequest: true,
    });
    clock.setOffset(2 * DAY);
    await client.createCommunication({ channel: 'meeting', counterpart: 'Operations weekly', subject: 'Crew Board is working well; no changes asked for', isRequest: false });
  } finally {
    clock.setOffset(0);
  }

  return workspace.id;
}

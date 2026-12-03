import { describe, expect, it } from 'vitest';
import ledgerRows from './fixtures/ledger.json';
import { parseLedger, parseProposals, sheetDate } from '@/lib/sources/sheets';
import { cashFromWon, channels, clientList, funnel, growth, ltv, moneyTotals, monthly, otherMoneyIn, rate, unitEconomics, upworkPeriod, weekly, daysSinceMoneyIn, newsletterNow, newsletterPeriod, newsletterRate, newsletterWeeks, sourceName } from '@/lib/metrics';
import { dayIn, ignoreList, parseSubs, parseStats } from '@/lib/sources/beehiiv';
import { channelOf, stageOf } from '@/lib/stages';
import { parsePipeline } from '@/lib/sources/pipelineSheet';
import { splitNameValue } from '@/lib/sources/clickup';
import { makePeriod } from '@/lib/period';
import type { StageEvent, Proposal } from '@/lib/types';

const ledger = parseLedger(ledgerRows as unknown as string[][]);
const TODAY = '2026-09-17';
const all = makePeriod('all', TODAY);
const NAMES = ['Upwork', 'Cold email', 'Network', 'Website'];

describe('money, against the Dashboard cells of the sheet the fixture was copied from', () => {
  it('matches REVENUE IN, COSTS OUT and PROFIT to the cent', () => {
    const m = moneyTotals(ledger, all);
    expect(m.revenueIn).toBe(1210);
    expect(m.costsOut).toBe(1507.25);
    expect(m.profit).toBe(-297.25);
  });
  it('cash collected counts only Received rows', () => {
    const m = moneyTotals(ledger, all);
    expect(m.cashCollected).toBe(1150);
    expect(m.pendingIn).toBe(60);
  });
  it('channels follow the configured list, Overhead last, and Overhead earns nothing', () => {
    const c = channels(ledger, all, NAMES);
    expect(c.map((x) => x.channel)).toEqual(['Upwork', 'Cold email', 'Network', 'Website', 'Overhead']);
    expect(c.find((x) => x.channel === 'Network')?.inAmt).toBe(1000);
    expect(c.find((x) => x.channel === 'Overhead')?.inAmt).toBe(0);
    expect(c.find((x) => x.channel === 'Website')?.costPerDollar).toBeNull();
  });
  it('LTV is cash received per distinct paying client', () => {
    const l = ltv(ledger);
    expect(l.clients).toBe(4);
    expect(l.total).toBe(1150);
    expect(l.perClient).toBeCloseTo(287.5);
  });
  it('monthly running total ends at the all time profit', () => {
    const m = monthly(ledger, TODAY, 6);
    expect(m[m.length - 1].running).toBe(-297.25);
    expect(m[m.length - 1].month).toBe('2026-09');
  });
  it('days since money came in reads the newest In row', () => {
    expect(daysSinceMoneyIn(ledger, TODAY)).toBe(2);
  });
  it('sheet dates in either form become YYYY-MM-DD', () => {
    expect(sheetDate('2026-09-15')).toBe('2026-09-15');
    expect(sheetDate(46280)).toBe('2026-09-15');
  });
});

describe('periods', () => {
  it('week starts on Monday, month and quarter are calendar', () => {
    expect(makePeriod('week', TODAY).start).toBe('2026-09-14');
    expect(makePeriod('month', TODAY).start).toBe('2026-09-01');
    expect(makePeriod('quarter', TODAY).start).toBe('2026-07-01');
    expect(makePeriod('quarter', TODAY).compareStart).toBe('2026-04-13');
  });
  it('custom swaps a backwards range and labels it', () => {
    const c = makePeriod('custom', TODAY, { start: '2026-09-08', end: '2026-08-07' });
    expect([c.start, c.end]).toEqual(['2026-08-07', '2026-09-08']);
    expect(c.label).toBe('Aug 7 to Sep 8');
  });
  it('funnel hands back the dates behind each count', () => {
    const log = [
      { at: '2026-09-02T10:00:00Z', taskId: 'a', task: 'A', from: '', to: 'meeting booked', how: 'webhook' },
      { at: '2026-09-04T10:00:00Z', taskId: 'manual-1', task: 'Coffee with Ana', from: '', to: 'meeting booked', how: 'manual, source Network' },
    ];
    const f = funnel(log, [], all);
    expect(f.meetingDates).toEqual(['2026-09-02', '2026-09-04']);
    expect(f.meetingCards[1].name).toBe('Coffee with Ana');
    expect(f.meetingCards[1].source).toBe('Network');
  });
});

describe('cash from the won clients', () => {
  it('matches a card to its ledger rows by company, name, or first word', () => {
    const card = (name: string, company: string) => ({ id: name, name, status: 'closed won', url: '', dateCreated: '', dateUpdated: '', dateClosed: null, dueDate: null, company, dealValue: null, source: '', offer: '', niche: '', proposalLink: '', meetingLink: '' });
    const won = [card('Maria Lopez, Harbor Reception', 'Harbor Reception'), card('Tom Becker, Northwind Labs LLC', 'Northwind Labs LLC'), card('Aisha Rahman, Brightline Talent', 'Brightline Talent')];
    expect(cashFromWon(ledger, won, { start: '2026-09-01', end: '2026-09-30' })).toBe(150);
    expect(cashFromWon(ledger, won, all)).toBe(150);
  });
});

describe('rates keep the sample size rule', () => {
  it('shows a fraction under the floor and a percentage above it', () => {
    expect(rate(2, 6).pct).toBeNull();
    expect(rate(3, 10).pct).toBe(30);
    expect(rate(6, 40, 50).pct).toBeNull();
  });
});

describe('pipeline funnel from the stage log', () => {
  const log: StageEvent[] = [
    { at: '2026-09-01T10:00:00Z', taskId: 'a', task: 'A', from: '', to: 'intake', how: 'webhook' },
    { at: '2026-09-02T10:00:00Z', taskId: 'a', task: 'A', from: 'intake', to: 'meeting booked', how: 'webhook' },
    { at: '2026-09-05T10:00:00Z', taskId: 'a', task: 'A', from: 'meeting booked', to: 'proposal sent', how: 'webhook' },
    { at: '2026-09-09T10:00:00Z', taskId: 'a', task: 'A', from: 'proposal sent', to: 'closed won', how: 'webhook' },
    { at: '2026-09-03T10:00:00Z', taskId: 'b', task: 'B', from: '', to: 'meeting booked', how: 'backfill, estimated' },
    { at: '2026-09-12T10:00:00Z', taskId: 'b', task: 'B', from: 'meeting booked', to: 'closed lost', how: 'webhook' },
    { at: '2026-09-11T10:00:00Z', taskId: 'a', task: 'A', from: 'closed won', to: 'meeting booked', how: 'webhook' },
  ];
  const cards = [
    { id: 'a', name: 'A', status: 'closed won', url: '', dateCreated: '', dateUpdated: '', dateClosed: null, dueDate: null, company: 'A co', dealValue: 2500, source: 'Upwork', offer: '', niche: '', proposalLink: '', meetingLink: '' },
    { id: 'b', name: 'B', status: 'closed lost', url: '', dateCreated: '', dateUpdated: '', dateClosed: null, dueDate: null, company: 'B co', dealValue: null, source: 'Referral', offer: '', niche: '', proposalLink: '', meetingLink: '' },
  ];
  it('counts first entries only, once per card and stage', () => {
    const f = funnel(log, cards, { start: '2026-09-01', end: '2026-09-30' });
    expect(f.meetings).toBe(2);
    expect(f.proposals).toBe(1);
    expect(f.won).toBe(1);
    expect(f.lost).toBe(1);
    expect(f.wonValue).toBe(2500);
    expect(f.estimated).toBe(true);
  });
  it('respects the period', () => {
    const f = funnel(log, cards, { start: '2026-09-08', end: '2026-09-30' });
    expect(f.meetings).toBe(0);
    expect(f.won).toBe(1);
  });
  it('weekly series lands events in the right Monday bucket', () => {
    const w = weekly(log, ledger, TODAY, 4);
    expect(w.map((x) => x.week)).toEqual(['2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14']);
    expect(w[1].meetings).toBe(2);
    expect(w[2].won).toBe(1);
    expect(w[3].cash).toBe(100);
  });
});

describe('upwork', () => {
  const p = (d: string, extra: Partial<Proposal> = {}): Proposal => ({
    uid: d, submittedAt: d + 'T12:00:00Z', title: 't', client: '', connects: 10, boost: 0,
    viewed: false, interviewed: false, hired: false, withdrawn: false, invitation: false, position: null, responseMinutes: null, ...extra,
  });
  it('excludes withdrawn from the sent count, charges their connects, and never adds the boost twice', () => {
    const u = upworkPeriod([p('2026-09-10', { viewed: true }), p('2026-09-11', { withdrawn: true }), p('2026-09-12', { boost: 5 })], all);
    expect(u.sent).toBe(2);
    expect(u.withdrawn).toBe(1);
    expect(u.connects).toBe(30);
    expect(u.dollars).toBeCloseTo(4.5);
  });
  it('the five rates, on a sample small enough to fit a single week', () => {
    // 10 sent, 5 viewed, 2 of those replied, 1 of those hired. 100 connects, $15.
    const rows = [
      p('2026-09-14', { uid: 'a', viewed: true, interviewed: true, hired: true }),
      p('2026-09-15', { uid: 'b', viewed: true, interviewed: true }),
      p('2026-09-16', { uid: 'c', viewed: true }),
      p('2026-09-16', { uid: 'd', viewed: true }),
      p('2026-09-17', { uid: 'e', viewed: true }),
      ...Array.from({ length: 5 }, (_, i) => p('2026-09-17', { uid: 'f' + i })),
    ];
    const week = makePeriod('week', TODAY);
    const u = upworkPeriod(rows, week);
    expect(u.sent).toBe(10);
    expect(u.viewed).toBe(5);
    expect(u.replies).toBe(2);
    expect(u.hired).toBe(1);
    expect(u.viewRate.pct).toBe(50);        // viewed / sent
    expect(u.replyRate.pct).toBe(20);       // replied / sent
    expect(u.conversionRate.pct).toBe(40);  // replied / viewed
    expect(u.hireRate.pct).toBe(10);        // hired / sent
    expect(u.dollars).toBeCloseTo(15);
    expect(u.costPerReply).toBeCloseTo(7.5);
    expect(u.cac).toBeCloseTo(15);
    expect(u.thin).toBe(true);
  });
  it('a rate with nothing in the denominator stays empty, and per unit costs stay null', () => {
    const u = upworkPeriod([], all);
    expect(u.viewRate.pct).toBeNull();
    expect(u.conversionRate.pct).toBeNull();
    expect(u.costPerReply).toBeNull();
    expect(u.cac).toBeNull();
  });
  it('a hundred applications is no longer a thin sample', () => {
    const rows = Array.from({ length: 100 }, (_, i) => p('2026-09-1' + (i % 8), { uid: 'n' + i, viewed: i % 4 === 0 }));
    expect(upworkPeriod(rows, all).thin).toBe(false);
  });
});

describe('stage and channel names from any CRM', () => {
  it('reads free text stage names into the five stages', () => {
    expect(stageOf('Discovery call booked')).toBe('meeting booked');
    expect(stageOf('Proposal / quote sent')).toBe('proposal sent');
    expect(stageOf('Won 🎉')).toBe('closed won');
    expect(stageOf('Lost')).toBe('closed lost');
    expect(stageOf('New lead')).toBe('intake');
    expect(stageOf('closed won')).toBe('closed won');
  });
  it('maps a card source onto the configured channels', () => {
    expect(channelOf('Upwork', NAMES)).toBe('Upwork');
    expect(channelOf('Referral from Ana', NAMES)).toBe('Network');
    expect(channelOf('Cold email (Instantly)', NAMES)).toBe('Cold email');
    expect(channelOf('Website / inbound', NAMES)).toBe('Website');
    expect(channelOf('LinkedIn DM', ['Marketplaces', 'Outreach'])).toBe('Marketplaces');
  });
  it('turns a Pipeline tab into cards and dated stage events', () => {
    const rows = [
      ['Name', 'Company', 'Stage', 'Source', 'Deal value', 'Due date', 'Link', 'Meeting booked on', 'Proposal sent on', 'Closed on', 'Created on'],
      ['Maria Lopez', 'Harbor Reception', 'Won', 'Referral', '2500', '', '', '2026-09-02', '2026-09-05', '2026-09-09', '2026-09-01'],
      ['Tom Becker', 'Northwind', 'Call booked', 'Upwork', '', '2026-09-20', '', '2026-09-10', '', '', ''],
      ['', '', '', '', '', '', '', '', '', '', ''],
    ];
    const { cards, events } = parsePipeline(rows);
    expect(cards.map((c) => c.status)).toEqual(['closed won', 'meeting booked']);
    expect(cards[0].dealValue).toBe(2500);
    const f = funnel(events, cards, { start: '2026-09-01', end: '2026-09-30' });
    expect(f.meetings).toBe(2);
    expect(f.proposals).toBe(1);
    expect(f.won).toBe(1);
    expect(f.wonDates).toEqual(['2026-09-09']);
  });
});

describe('a deal value written into the ClickUp card name', () => {
  it('reads the amount and gives back the name without it', () => {
    expect(splitNameValue('$300 · Maria Lopez, Harbor Reception')).toEqual({ name: 'Maria Lopez, Harbor Reception', value: 300 });
    expect(splitNameValue('$2,500 · Tom Becker, Northwind')).toEqual({ name: 'Tom Becker, Northwind', value: 2500 });
    expect(splitNameValue('$1,234.50 · Ada Reyes')).toEqual({ name: 'Ada Reyes', value: 1234.5 });
    expect(splitNameValue('$10 • Sam Okafor')).toEqual({ name: 'Sam Okafor', value: 10 });
  });
  it('leaves a normal name alone', () => {
    expect(splitNameValue('Maria Lopez, Harbor Reception')).toEqual({ name: 'Maria Lopez, Harbor Reception', value: null });
    expect(splitNameValue('Priced at $300')).toEqual({ name: 'Priced at $300', value: null });
    expect(splitNameValue('$ · Tom Becker')).toEqual({ name: '$ · Tom Becker', value: null });
  });
});

describe('the Upwork proposals tab', () => {
  const rows = [
    ['Sent at', 'Job', 'Client', 'Connects', 'Boost', 'Position', 'Response minutes', 'Viewed', 'Replied', 'Hired', 'Withdrawn', 'Invitation', 'Uid', 'Job url'],
    ['2026-09-10 11:00:00', 'GHL snapshot', 'United States', '70', '50', '4', '18', 'yes', 'yes', 'yes', '', '', 'a1', 'https://x'],
    ['2026-09-09 09:00:00', 'Something else', 'Spain', '12', '', '', '', '', '', '', '', '', 'a2', 'https://y'],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ];
  const got = parseProposals(rows);

  it('drops the empty rows and keeps the rest', () => {
    expect(got.length).toBe(2);
  });

  it('reads the three stages as separate answers', () => {
    expect(got[0]).toMatchObject({ viewed: true, interviewed: true, hired: true, connects: 70, boost: 50, position: 4, responseMinutes: 18 });
    expect(got[1]).toMatchObject({ viewed: false, interviewed: false, hired: false, boost: 0 });
  });

  it('leaves an unknown position or speed empty rather than calling it zero', () => {
    expect(got[1].position).toBe(null);
    expect(got[1].responseMinutes).toBe(null);
  });
});

describe('clients, CAC, LTV and growth, from a small ledger worked out by hand', () => {
  const row = (date: string, direction: string, channel: string, category: string, who: string, amount: number, status = direction === 'In' ? 'Received' : 'Paid') =>
    ({ date, direction, channel, category, who, amount, howPaid: '', status, notes: '', sourceId: '' });
  const CATS = ['Consultation', 'Build'];
  const book = [
    row('2026-07-10', 'In', 'Network', 'Consultation', 'Ana Ruiz', 500),
    row('2026-07-20', 'Out', 'Upwork', 'Lead generation', 'Upwork', 100),
    row('2026-08-05', 'In', 'Upwork', 'Build', 'Borealis Ltd', 300),
    row('2026-08-06', 'Out', 'Upwork', 'Lead generation', 'Upwork', 200),
    row('2026-08-20', 'Out', 'Cold email', 'Software', 'Mailer', 150),
    row('2026-08-25', 'Out', 'Overhead', 'Education', 'Course', 400),
    row('2026-09-02', 'In', 'Upwork', 'Build', 'borealis ltd ', 200),          // same client, different typing
    row('2026-09-03', 'In', 'Upwork', 'Software', 'Tool refund', 90),           // a refund, not a client
    row('2026-09-04', 'In', 'Upwork', 'Build', 'Cedar Co', 100, 'Pending'),     // not paid yet, not a client yet
  ];
  it('a client is counted once, on the channel of the first payment, and a refund is not a client', () => {
    const c = clientList(book, CATS);
    expect(c.map((x) => x.who)).toEqual(['Ana Ruiz', 'Borealis Ltd']);
    expect(c[1]).toMatchObject({ channel: 'Upwork', first: '2026-08-05', revenue: 500 });
    expect(otherMoneyIn(book, CATS, all).amount).toBe(190);
  });
  it('CAC is channel spend per client and LTV is cash per client', () => {
    const u = unitEconomics(book, NAMES, CATS);
    const up = u.rows.find((r) => r.channel === 'Upwork');
    expect(up).toMatchObject({ clients: 1, spend: 300, cac: 300, ltv: 500 });
    expect(up?.backPerDollar).toBeCloseTo(500 / 300);
    const cold = u.rows.find((r) => r.channel === 'Cold email');
    expect(cold).toMatchObject({ clients: 0, spend: 150, cac: null, ltv: null, backPerDollar: 0 });
    expect(u.rows.find((r) => r.channel === 'Network')).toMatchObject({ clients: 1, spend: 0, cac: 0, ltv: 500, backPerDollar: null });
  });
  it('combined CAC leaves Overhead out and combined LTV covers every client', () => {
    const { all: a } = unitEconomics(book, NAMES, CATS);
    expect(a.clients).toBe(2);
    expect(a.spend).toBe(450);
    expect(a.cac).toBe(225);
    expect(a.ltv).toBe(500);
  });
  it('growth has one point per month with no gaps and ends at the totals', () => {
    const log: StageEvent[] = [
      { at: '2026-08-03T10:00:00Z', taskId: 'a', task: 'A', from: '', to: 'meeting booked', how: 'webhook' },
      { at: '2026-09-01T10:00:00Z', taskId: 'a', task: 'A', from: 'meeting booked', to: 'meeting booked', how: 'webhook' },
      { at: '2026-09-09T10:00:00Z', taskId: 'b', task: 'B', from: '', to: 'meeting booked', how: 'webhook' },
    ];
    const g = growth(book, log, CATS, '2026-10-05', 'month');
    expect(g.map((x) => x.start)).toEqual(['2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01']);
    expect(g.map((x) => x.moneyIn)).toEqual([500, 300, 390, 0]);
    expect(g.map((x) => x.meetings)).toEqual([0, 1, 1, 0]);
    expect(g.map((x) => x.newClients)).toEqual([1, 1, 0, 0]);
    expect(g[1]).toMatchObject({ cac: 225, ltv: 400, clientsToDate: 2 });
    const last = g[g.length - 1];
    expect(last.partial).toBe(true);
    expect(last.inToDate).toBe(1190);
    expect(last.profitToDate).toBe(1190 - 850);
    expect(last).toMatchObject({ cac: 225, ltv: 500 });
    expect(last.inToDate).toBe(moneyTotals(book, all).revenueIn);
  });
  it('growth by week counts every row exactly once', () => {
    const g = growth(book, [], CATS, '2026-10-05', 'week');
    expect(g.reduce((s, x) => s + x.moneyIn, 0)).toBe(1190);
    expect(g.reduce((s, x) => s + x.moneyOut, 0)).toBe(850);
    expect(g[0].start).toBe('2026-07-06');
  });
});

describe('newsletter', () => {
  const sub = (date: string, status = 'active', source = '', campaign = '') => ({ date, status, source, campaign });
  const data = (subs: ReturnType<typeof sub>[]) => ({ subs, stats: null, ignored: 0, capped: false });
  const d = data([
    sub('2026-08-31', 'active', 'linkedin', 'audit'), sub('2026-09-02', 'active', 'LinkedIn', 'Audit'), sub('2026-09-03', 'inactive', 'linkedin', 'post'),
    sub('2026-09-15', 'active'), sub('2026-09-16', 'pending', 'linkedin', 'audit'), sub('2026-09-16', 'active', 'website', ''),
  ]);

  it('names a source, and a sign up with no tag is direct', () => {
    expect(sourceName('linkedin', 'audit')).toBe('linkedin / audit');
    expect(sourceName('LinkedIn', '')).toBe('linkedin');
    expect(sourceName('', '')).toBe('direct');
  });
  it('counts subscribers today and the ones who left', () => {
    expect(newsletterNow(d)).toEqual({ active: 4, left: 1 });
  });
  it('counts sign ups in the period by source, biggest first, and never an unconfirmed one', () => {
    const p = newsletterPeriod(d, makePeriod('month', TODAY));
    expect(p.signUps).toBe(4);
    expect(p.leftSince).toBe(1);
    expect(p.signUpsBefore).toBe(1);
    expect(p.sources).toEqual([{ name: 'direct', count: 1 }, { name: 'linkedin / audit', count: 1 }, { name: 'linkedin / post', count: 1 }, { name: 'website', count: 1 }]);
    expect(newsletterPeriod(d, all).sources[0]).toEqual({ name: 'linkedin / audit', count: 2 });
    expect(newsletterPeriod(d, all).signUpsBefore).toBeNull();
  });
  it('adds subscribers up by week, ends on the number of subscribers today, and shows at least 8 weeks', () => {
    const w = newsletterWeeks(d, TODAY);
    expect(w).toHaveLength(8);
    expect(w[w.length - 1]).toEqual({ week: '2026-09-14', added: 2, total: 4 });
    expect(w[w.length - 3]).toEqual({ week: '2026-08-31', added: 2, total: 2 });
    expect(newsletterWeeks(data([]), TODAY).every((x) => x.total === 0)).toBe(true);
  });
  it('shows a rate as a fraction under 10 emails and never invents one', () => {
    expect(newsletterRate(null, 0, 0)).toBeNull();
    expect(newsletterRate(0, 0, 0)?.whole).toBe(0);
    expect(newsletterRate(0.5, 3, 7)).toMatchObject({ part: 3, whole: 7, pct: null });
  });
  it('reads the reported rate on whichever scale matches the counts', () => {
    expect(newsletterRate(0.8, 9, 12)?.pct).toBeCloseTo(80);
    expect(newsletterRate(54.2, 52, 96)?.pct).toBeCloseTo(54.2);
    expect(newsletterRate(0.4, 1, 200)?.pct).toBeCloseTo(0.4);
    expect(newsletterRate(null, 52, 96)?.pct).toBeCloseTo(54.17, 1);
  });
});

describe('newsletter reader', () => {
  it('drops test sign ups by any piece of their address and keeps no address', () => {
    const ignore = ignoreList(' Test@ , example.org ,');
    expect(ignore).toEqual(['test@', 'example.org']);
    const { subs, ignored } = parseSubs([
      { email: 'reader@example.com', status: 'active', created: 1789560000, utm_source: 'linkedin', utm_campaign: 'audit' },
      { email: 'My.TEST@example.com', status: 'active', created: 1789560000 },
      { email: 'me@example.org', status: 'active', created: 1789560000 },
    ], ignore, 'UTC');
    expect(ignored).toBe(2);
    expect(subs).toEqual([{ date: dayIn('UTC', 1789560000), status: 'active', source: 'linkedin', campaign: 'audit' }]);
    expect(JSON.stringify(subs)).not.toContain('@');
  });
  it('puts a sign up on the right day for the timezone', () => {
    expect(dayIn('UTC', 1789603200)).toBe('2026-09-17');
    expect(dayIn('America/Chicago', 1789603200)).toBe('2026-09-16');
  });
  it('reads the totals, and answers null when Beehiiv sent none', () => {
    expect(parseStats(undefined)).toBeNull();
    expect(parseStats({ total_sent: 12, total_unique_opened: 9, total_clicked: 6, average_open_rate: 0.8 })).toEqual({ sent: 12, opened: 9, clicked: 6, openRate: 0.8, clickRate: null });
  });
});

describe('revenue (signed) and cash collected, like the sheet Dashboard since 2026-12-03', () => {
  const CATS = ['Consultation', 'Build', 'Maintenance', 'Training', 'Other'];
  const row = (date: string, direction: string, category: string, amount: number, status = 'Received') =>
    ({ date, direction, channel: 'Upwork', category, who: 'X', amount, howPaid: '', status, notes: '', sourceId: '' });
  const books = [
    row('2026-11-01', 'In', 'Build', 1000),
    row('2026-11-02', 'In', 'Software', 529.8),          // refund from a tool: not cash collected
    row('2026-11-03', 'In', 'Training', 250),
    row('2026-11-04', 'Out', 'Training', 250, 'Paid'),   // refund to a client: comes off
    row('2026-11-05', 'In', 'Build', 400, 'Pending'),    // not landed yet
    row('2026-11-06', 'Out', 'Software', 99, 'Paid'),
  ];
  const deals = [
    { date: '2026-11-01', client: 'A', channel: 'Upwork', category: 'Build', value: 1000, status: 'Done', notes: '' },
    { date: '2026-11-03', client: 'B', channel: 'Upwork', category: 'Training', value: 1000, status: 'Cancelled', notes: '' },
    { date: '2026-11-20', client: 'C', channel: 'Upwork', category: 'Build', value: 1650, status: 'Open', notes: '' },
  ];
  const nov = { start: '2026-11-01', end: '2026-11-30' };

  it('counts signed work without cancelled deals, and client cash net of client refunds', async () => {
    const { revenueAndCash, signedMonthly } = await import('@/lib/metrics');
    const rc = revenueAndCash(deals, books, CATS, nov);
    expect(rc.revenue).toBe(2650);
    expect(rc.cash).toBe(1000);
    expect(rc.owedAllTime).toBe(1650);
    expect(rc.openDeals.map((d) => d.client)).toEqual(['C']);
    const last = signedMonthly(deals, books, CATS, '2026-11-25', 2).pop()!;
    expect([last.signed, last.cash, last.signedRun, last.cashRun]).toEqual([2650, 1000, 2650, 1000]);
  });
});

/**
 * Every number on the dashboard is computed here, from raw rows, with no
 * fetching. That keeps the numbers testable and lets the page filter without
 * asking the server again.
 */
import type { Booking, Card, LedgerRow, SignedRow, NewsletterData, NewsletterSub, Proposal, RecurringRow, RetroDay, RunRow, StageEvent, InstantlyData } from './types';
import { addDays, daysBetween, inPeriod, lastWeeks, weekStart } from './period';
import { STAGES, type Stage } from './stages';

export { STAGES, type Stage };
export const OVERHEAD = 'Overhead';
export const CONNECT_PRICE = 0.15;   // what Upwork charges per connect, in dollars

/* ------------------------------------------------------------------ rates */

export interface Rate {
  part: number;
  whole: number;
  pct: number | null;   // null when the sample is too small to read as a percentage
  minN: number;
}

/** The sample size rule: under `minN` in the denominator, a rate is a fraction, never a percentage. */
export function rate(part: number, whole: number, minN = 10): Rate {
  return { part, whole, pct: whole >= minN && whole > 0 ? (100 * part) / whole : null, minN };
}

/* ------------------------------------------------------------------ money */

const isIn = (r: LedgerRow) => r.direction === 'In';
const isOut = (r: LedgerRow) => r.direction === 'Out';
const sum = (rows: LedgerRow[]) => Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;

export interface MoneyTotals {
  revenueIn: number;      // every In row, the sheet's own definition
  costsOut: number;
  profit: number;
  margin: number | null;
  cashCollected: number;  // In rows marked Received
  pendingIn: number;      // In rows marked Pending
}

export function moneyTotals(ledger: LedgerRow[], p: { start: string; end: string }): MoneyTotals {
  const rows = ledger.filter((r) => inPeriod(r.date, p));
  const revenueIn = sum(rows.filter(isIn));
  const costsOut = sum(rows.filter(isOut));
  const profit = Math.round((revenueIn - costsOut) * 100) / 100;
  return {
    revenueIn,
    costsOut,
    profit,
    margin: revenueIn > 0 ? profit / revenueIn : null,
    cashCollected: sum(rows.filter((r) => isIn(r) && r.status === 'Received')),
    pendingIn: sum(rows.filter((r) => isIn(r) && r.status === 'Pending')),
  };
}

/* ------------------------------------------ revenue (signed) and cash collected */

/**
 * Revenue is signed work, from the Signed tab: every deal by the day it was
 * signed, paid or not, Cancelled left out. Cash collected is client money that
 * landed: ledger In rows with an income category (not Other, not Pending),
 * minus Out rows with an income category, which are refunds to clients. A
 * refund from a tool is not cash collected. Same rules as the sheet's Dashboard.
 */
const liveDeal = (s: SignedRow) => s.status.trim().toLowerCase() !== 'cancelled';
const incomeCats = (categories: string[]) => categories.map((c) => c.toLowerCase()).filter((c) => c !== 'other');

export function clientCash(ledger: LedgerRow[], categories: string[], p: { start: string; end: string }): number {
  const cats = incomeCats(categories);
  let total = 0;
  for (const r of ledger) {
    if (!inPeriod(r.date, p) || !cats.includes(r.category.trim().toLowerCase())) continue;
    if (isIn(r) && r.status !== 'Pending') total += r.amount;
    else if (isOut(r)) total -= r.amount;
  }
  return Math.round(total * 100) / 100;
}

export function signedRevenue(signed: SignedRow[], p: { start: string; end: string }): number {
  return Math.round(signed.filter((s) => liveDeal(s) && inPeriod(s.date, p)).reduce((t, s) => t + s.value, 0) * 100) / 100;
}

export interface RevenueCash { revenue: number; cash: number; owedAllTime: number; openDeals: SignedRow[] }

/** Revenue and cash in the period, plus what clients still owe, all time. */
export function revenueAndCash(signed: SignedRow[], ledger: LedgerRow[], categories: string[], p: { start: string; end: string }): RevenueCash {
  const all = { start: '0000-01-01', end: '9999-12-31' };
  const owed = signedRevenue(signed, all) - clientCash(ledger, categories, all);
  return {
    revenue: signedRevenue(signed, p),
    cash: clientCash(ledger, categories, p),
    owedAllTime: Math.max(0, Math.round(owed * 100) / 100),
    openDeals: signed.filter((s) => s.status.trim().toLowerCase() === 'open'),
  };
}

export interface SignedMonth { month: string; label: string; signed: number; cash: number; signedRun: number; cashRun: number }

/** Signed against collected, month by month and added up, over the same rolling months as `monthly`. */
export function signedMonthly(signed: SignedRow[], ledger: LedgerRow[], categories: string[], today: string, months = 6): SignedMonth[] {
  const [y, m] = today.split('-').map(Number);
  const out: SignedMonth[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    const start = `${key}-01`;
    const end = new Date(Date.UTC(y, m - i, 0)).toISOString().slice(0, 10);
    const upTo = { start: '0000-01-01', end };
    out.push({
      month: key,
      label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }),
      signed: signedRevenue(signed, { start, end }),
      cash: clientCash(ledger, categories, { start, end }),
      signedRun: signedRevenue(signed, upTo),
      cashRun: clientCash(ledger, categories, upTo),
    });
  }
  return out;
}

export interface MonthPoint { month: string; label: string; inAmt: number; outAmt: number; net: number; running: number }

/** Six rolling months, like the Calc tab: EOMONTH(TODAY(),-6)+1 onward. */
export function monthly(ledger: LedgerRow[], today: string, months = 6): MonthPoint[] {
  const [y, m] = today.split('-').map(Number);
  const out: MonthPoint[] = [];
  let running = 0;
  // Profit to date starts from everything before the first shown month.
  const firstMonth = new Date(Date.UTC(y, m - 1 - (months - 1), 1)).toISOString().slice(0, 7);
  running = sum(ledger.filter((r) => r.date.slice(0, 7) < firstMonth && isIn(r))) - sum(ledger.filter((r) => r.date.slice(0, 7) < firstMonth && isOut(r)));
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    const rows = ledger.filter((r) => r.date.slice(0, 7) === key);
    const inAmt = sum(rows.filter(isIn));
    const outAmt = sum(rows.filter(isOut));
    running = Math.round((running + inAmt - outAmt) * 100) / 100;
    out.push({ month: key, label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), inAmt, outAmt, net: Math.round((inAmt - outAmt) * 100) / 100, running });
  }
  return out;
}

export function spendByCategory(ledger: LedgerRow[], p: { start: string; end: string }): { category: string; amount: number }[] {
  const map = new Map<string, number>();
  for (const r of ledger) if (isOut(r) && inPeriod(r.date, p)) map.set(r.category || 'Other', (map.get(r.category || 'Other') ?? 0) + r.amount);
  return [...map].map(([category, amount]) => ({ category, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
}

/** Money in by the channel that found the client, biggest first. Received and pending both count, like the sheet's Revenue in. */
export function incomeByChannel(ledger: LedgerRow[], p: { start: string; end: string }): { channel: string; amount: number }[] {
  const map = new Map<string, number>();
  for (const r of ledger) if (isIn(r) && inPeriod(r.date, p)) map.set(r.channel || 'No channel', (map.get(r.channel || 'No channel') ?? 0) + r.amount);
  return [...map].map(([channel, amount]) => ({ channel, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount);
}

export interface ChannelRow { channel: string; inAmt: number; outAmt: number; net: number; costPerDollar: number | null }

/** One row per channel, Overhead last. `names` is the business's own list, without Overhead. */
export function channels(ledger: LedgerRow[], p: { start: string; end: string }, names: string[]): ChannelRow[] {
  return [...names, OVERHEAD].map((channel) => {
    const rows = ledger.filter((r) => r.channel === channel && inPeriod(r.date, p));
    const inAmt = sum(rows.filter(isIn));
    const outAmt = sum(rows.filter(isOut));
    return { channel, inAmt, outAmt, net: Math.round((inAmt - outAmt) * 100) / 100, costPerDollar: inAmt > 0 ? outAmt / inAmt : null };
  });
}

/** Rows the channel table cannot count: no channel, or a channel outside the list. */
export function unchannelled(ledger: LedgerRow[], names: string[]): LedgerRow[] {
  return ledger.filter((r) => !names.includes(r.channel) && r.channel !== OVERHEAD);
}

export interface Ltv { perClient: number | null; clients: number; total: number }

/** Average cash received per paying client, all time. Small n is the whole story right now. */
export function ltv(ledger: LedgerRow[]): Ltv {
  const paid = ledger.filter((r) => isIn(r) && r.status === 'Received');
  const clients = new Set(paid.map((r) => r.who.trim()).filter(Boolean));
  const total = sum(paid);
  return { perClient: clients.size ? total / clients.size : null, clients: clients.size, total };
}

export function fixedMonthly(recurring: RecurringRow[]): number {
  return Math.round(recurring.reduce((s, r) => s + r.monthly, 0) * 100) / 100;
}

export function daysSinceMoneyIn(ledger: LedgerRow[], today: string): number | null {
  const dates = ledger.filter((r) => isIn(r) && r.status === 'Received').map((r) => r.date).sort();
  return dates.length ? daysBetween(dates[dates.length - 1], today) : null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Cash received from the clients behind the won cards, matched on the company or the name. */
export function cashFromWon(ledger: LedgerRow[], won: Card[], p: { start: string; end: string }): number {
  const keys = won.flatMap((c) => [c.company, c.name.split(',').pop() ?? '', c.name]).map(norm).filter((k) => k.length > 3);
  const first = (k: string) => k.split(' ').find((w) => w.length >= 4) ?? '';
  const firsts = new Set(keys.map(first).filter(Boolean));
  const hit = (who: string) => keys.some((k) => who.includes(k) || k.includes(who)) || firsts.has(first(who));
  return sum(ledger.filter((r) => isIn(r) && r.status === 'Received' && inPeriod(r.date, p) && hit(norm(r.who))));
}

/** LTV per channel: cash received over distinct paying clients, all time, by the ledger's own channel column. */
export function ltvByChannel(ledger: LedgerRow[], names: string[]): { channel: string; perClient: number | null; clients: number; total: number }[] {
  return names.map((channel) => {
    const paid = ledger.filter((r) => isIn(r) && r.status === 'Received' && r.channel === channel);
    const clients = new Set(paid.map((r) => r.who.trim()).filter(Boolean)).size;
    const total = sum(paid);
    return { channel, perClient: clients ? total / clients : null, clients, total };
  });
}

/** Days money was received in the period, oldest first, one entry per row. */
export function cashDates(ledger: LedgerRow[], p: { start: string; end: string }): { date: string; amount: number; who: string }[] {
  return ledger.filter((r) => isIn(r) && r.status === 'Received' && inPeriod(r.date, p)).map((r) => ({ date: r.date, amount: r.amount, who: r.who })).sort((a, b) => a.date.localeCompare(b.date));
}

/* --------------------------------------------------------------- pipeline */

/** First time each card reached each stage, from the stage log. */
export function firstEntries(log: StageEvent[]): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const e of log) {
    if (!e.taskId || !e.to) continue;
    const per = out.get(e.taskId) ?? new Map<string, string>();
    const day = e.at.slice(0, 10);
    if (!per.has(e.to) || day < (per.get(e.to) as string)) per.set(e.to, day);
    out.set(e.taskId, per);
  }
  return out;
}

export interface FunnelCounts {
  meetings: number; proposals: number; won: number; lost: number; wonValue: number;
  meetingCards: Card[]; proposalCards: Card[]; wonCards: Card[];
  meetingDates: string[]; proposalDates: string[]; wonDates: string[];   // YYYY-MM-DD, sorted
  estimated: boolean;   // true when any counted date came from the backfill, not a webhook
}

export function funnel(log: StageEvent[], cards: Card[], p: { start: string; end: string }): FunnelCounts {
  const entries = firstEntries(log);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const hits = (stage: Stage): [string, string][] =>
    [...entries].filter(([, per]) => per.has(stage) && inPeriod(per.get(stage) as string, p))
      .map(([id, per]) => [id, per.get(stage) as string] as [string, string])
      .sort((a, b) => a[1].localeCompare(b[1]));
  const cardOf = (id: string, stage: Stage): Card => {
    const known = byId.get(id);
    if (known) return known;
    const manual = log.find((e) => e.taskId === id);
    const value = manual?.how.match(/value ([\d.]+)/)?.[1];
    return { id, name: manual?.task ?? id, status: stage, url: '', dateCreated: '', dateUpdated: '', dateClosed: null, dueDate: null, company: '', dealValue: value ? Number(value) : null, source: manual?.how.match(/source ([^,]+)/)?.[1] ?? '', offer: '', niche: '', proposalLink: '', meetingLink: '' };
  };
  const m = hits('meeting booked'), pr = hits('proposal sent'), w = hits('closed won');
  const meetingCards = m.map(([id]) => cardOf(id, 'meeting booked'));
  const proposalCards = pr.map(([id]) => cardOf(id, 'proposal sent'));
  const wonCards = w.map(([id]) => cardOf(id, 'closed won'));
  const lost = hits('closed lost').length;
  const estimated = log.some((e) => inPeriod(e.at.slice(0, 10), p) && /backfill/i.test(e.how));
  return {
    meetings: meetingCards.length, proposals: proposalCards.length, won: wonCards.length, lost,
    wonValue: wonCards.reduce((s, c) => s + (c.dealValue ?? 0), 0),
    meetingCards, proposalCards, wonCards, estimated,
    meetingDates: m.map(([, d]) => d), proposalDates: pr.map(([, d]) => d), wonDates: w.map(([, d]) => d),
  };
}

export interface WeekSeries { week: string; meetings: number; proposals: number; won: number; cash: number }

export function weekly(log: StageEvent[], ledger: LedgerRow[], today: string, n = 12): WeekSeries[] {
  const weeks = lastWeeks(today, n);
  const entries = firstEntries(log);
  const rows = weeks.map((week) => ({ week, meetings: 0, proposals: 0, won: 0, cash: 0 }));
  const idx = new Map(weeks.map((w, i) => [w, i]));
  for (const [, per] of entries) {
    for (const [stage, day] of per) {
      const i = idx.get(weekStart(day));
      if (i === undefined) continue;
      if (stage === 'meeting booked') rows[i].meetings++;
      if (stage === 'proposal sent') rows[i].proposals++;
      if (stage === 'closed won') rows[i].won++;
    }
  }
  for (const r of ledger) {
    if (!isIn(r) || r.status !== 'Received') continue;
    const i = idx.get(weekStart(r.date));
    if (i !== undefined) rows[i].cash += r.amount;
  }
  return rows;
}

export function openCards(cards: Card[]): Card[] {
  return cards.filter((c) => c.status !== 'closed won' && c.status !== 'closed lost');
}

export function waitingOnYou(cards: Card[], today: string): Card[] {
  return openCards(cards).filter((c) => c.dueDate && c.dueDate.slice(0, 10) <= today).sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
}

export function lastMoved(card: Card, log: StageEvent[]): string {
  const days = log.filter((e) => e.taskId === card.id).map((e) => e.at).sort();
  return days.length ? days[days.length - 1] : card.dateUpdated || card.dateCreated;
}

export function staleCards(cards: Card[], log: StageEvent[], today: string, days = 14): { card: Card; daysStill: number }[] {
  return openCards(cards)
    .map((card) => ({ card, daysStill: daysBetween(lastMoved(card, log).slice(0, 10), today) }))
    .filter((x) => x.daysStill >= days)
    .sort((a, b) => b.daysStill - a.daysStill);
}

export function byStage(cards: Card[]): Record<Stage, Card[]> {
  const out = Object.fromEntries(STAGES.map((s) => [s, [] as Card[]])) as Record<Stage, Card[]>;
  for (const c of cards) if ((STAGES as string[]).includes(c.status)) out[c.status as Stage].push(c);
  return out;
}

export function bookingsIn(bookings: Booking[], p: { start: string; end: string }): Booking[] {
  return bookings.filter((b) => inPeriod(b.createdAt.slice(0, 10), p) && b.status !== 'cancelled' && b.status !== 'rejected');
}

export function upcomingBookings(bookings: Booking[], nowIso: string): Booking[] {
  return bookings.filter((b) => b.start >= nowIso && b.status !== 'cancelled' && b.status !== 'rejected').sort((a, b) => a.start.localeCompare(b.start));
}

/** Spend per client and per meeting, by channel. The card's Source decides the channel. */
export interface ChannelEconomics { channel: string; spend: number; clients: number; meetings: number; cac: number | null; costPerMeeting: number | null }

export function channelEconomics(ledger: LedgerRow[], log: StageEvent[], cards: Card[], p: { start: string; end: string }, names: string[], channelOf: (source: string) => string): ChannelEconomics[] {
  const f = funnel(log, cards, p);
  return names.map((channel) => {
    const spend = sum(ledger.filter((r) => isOut(r) && r.channel === channel && inPeriod(r.date, p)));
    const clients = f.wonCards.filter((c) => channelOf(c.source) === channel).length;
    const meetings = f.meetingCards.filter((c) => channelOf(c.source) === channel).length;
    return { channel, spend, clients, meetings, cac: clients ? spend / clients : null, costPerMeeting: meetings ? spend / meetings : null };
  });
}

/* ------------------------------------------------------------- cold email */

export interface EmailPeriod { sent: number; people: number; humanReplies: number; machineReplies: number; days: number }

export function emailPeriod(data: InstantlyData, p: { start: string; end: string }): EmailPeriod {
  const pts = data.daily.filter((d) => inPeriod(d.date, p));
  return {
    sent: pts.reduce((s, d) => s + d.sent, 0),
    people: pts.reduce((s, d) => s + d.newPeople, 0),
    humanReplies: pts.reduce((s, d) => s + d.replies, 0),
    machineReplies: pts.reduce((s, d) => s + d.repliesAutomatic, 0),
    days: pts.length,
  };
}

export function emailAllTime(data: InstantlyData): { sent: number; bounced: number; people: number; human: number; bounceRate: Rate; humanRate: Rate } {
  const sent = data.campaigns.reduce((s, c) => s + c.sentAllTime, 0);
  const bounced = data.campaigns.reduce((s, c) => s + c.bouncedAllTime, 0);
  const people = data.campaigns.reduce((s, c) => s + c.peopleAllTime, 0);
  const human = data.campaigns.reduce((s, c) => s + c.humanRepliesAllTime, 0);
  return { sent, bounced, people, human, bounceRate: rate(bounced, sent), humanRate: rate(human, people) };
}

export function latestRun(runs: RunRow[]): RunRow | null {
  return runs.length ? [...runs].sort((a, b) => a.run.localeCompare(b.run))[runs.length - 1] : null;
}

export function runsTotals(runs: RunRow[]): { people: number; sent: number; positive: number; calls: number; positiveRate: Rate; meetingsPerThousand: number | null } {
  const people = runs.reduce((s, r) => s + r.people, 0);
  const sent = runs.reduce((s, r) => s + r.sent, 0);
  const positive = runs.reduce((s, r) => s + r.positive, 0);
  const calls = runs.reduce((s, r) => s + r.calls, 0);
  return { people, sent, positive, calls, positiveRate: rate(positive, people, 100), meetingsPerThousand: sent ? (1000 * calls) / sent : null };
}

/** Days since a new person was emailed, from the daily series. Null when never. */
export function daysSinceNewPerson(data: InstantlyData, today: string): number | null {
  const days = data.daily.filter((d) => d.newPeople > 0).map((d) => d.date).sort();
  return days.length ? daysBetween(days[days.length - 1], today) : null;
}

export function mailboxHealth(data: InstantlyData): { total: number; sending: number; warming: number; notSending: string[]; lowScore: string[] } {
  const sending = data.mailboxes.filter((m) => m.status === 1);
  return {
    total: data.mailboxes.length,
    sending: sending.length,
    warming: data.mailboxes.filter((m) => m.warmupStatus === 1).length,
    notSending: data.mailboxes.filter((m) => m.status !== 1).map((m) => m.email),
    lowScore: data.mailboxes.filter((m) => m.warmupScore < 90).map((m) => m.email),
  };
}

/* ----------------------------------------------------------------- upwork */

/**
 * Upwork rates read as a percentage in every period, however short it is,
 * because a week of applications is what he actually steers on. The fraction
 * behind the percentage is always printed next to it, and under THIN_SAMPLE
 * applications the page says in words that the number moves a lot. That is the
 * sample size rule kept honest without hiding the percentage.
 *
 * The five rates are the ones his proposal tracker shows, computed the same way:
 *   view rate        viewed  / sent    a client opened the application
 *   reply rate       replied / sent    a client wrote back
 *   conversion rate  replied / viewed  of the ones who read it, who answered
 *   cost per reply   connects spent, in dollars, / replies
 *   client cost      connects spent, in dollars, / hires
 */
export const THIN_SAMPLE = 50;

/** A rate that always resolves to a percentage when there is anything in the denominator. */
const upRate = (part: number, whole: number): Rate => rate(part, whole, 1);
const dollarsPer = (dollars: number, n: number): number | null => (n > 0 ? Math.round((dollars / n) * 100) / 100 : null);

export interface UpworkPeriod {
  sent: number; viewed: number; replies: number; hired: number; withdrawn: number;
  connects: number; boosts: number; dollars: number;
  viewRate: Rate; replyRate: Rate; conversionRate: Rate; hireRate: Rate; replyToHire: Rate;
  costPerReply: number | null;
  cac: number | null;          // what one client won cost in connects
  thin: boolean;               // fewer applications than THIN_SAMPLE, so every rate is jumpy
  proposals: Proposal[];
}

export function upworkPeriod(proposals: Proposal[], p: { start: string; end: string }): UpworkPeriod {
  const rows = proposals.filter((x) => inPeriod(x.submittedAt.slice(0, 10), p));
  const live = rows.filter((x) => !x.withdrawn);
  const viewed = live.filter((x) => x.viewed).length;
  const replies = live.filter((x) => x.interviewed).length;
  const hired = live.filter((x) => x.hired).length;
  // Vollna's `connects` already includes the boost, so the boost is not added again.
  const connects = rows.reduce((s, x) => s + x.connects, 0);
  const dollars = Math.round(connects * CONNECT_PRICE * 100) / 100;
  return {
    sent: live.length, viewed, replies, hired, withdrawn: rows.length - live.length,
    connects, boosts: rows.filter((x) => x.boost > 0).length, dollars,
    viewRate: upRate(viewed, live.length),
    replyRate: upRate(replies, live.length),
    conversionRate: upRate(replies, viewed),
    hireRate: upRate(hired, live.length),
    replyToHire: upRate(hired, replies),
    costPerReply: dollarsPer(dollars, replies),
    cac: dollarsPer(dollars, hired),
    thin: live.length < THIN_SAMPLE,
    proposals: rows.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
  };
}

export function upworkWeekly(proposals: Proposal[], today: string, n = 12): { week: string; sent: number; viewed: number; interviewed: number; hired: number }[] {
  const weeks = lastWeeks(today, n);
  const idx = new Map(weeks.map((w, i) => [w, i]));
  const rows = weeks.map((week) => ({ week, sent: 0, viewed: 0, interviewed: 0, hired: 0 }));
  for (const x of proposals) {
    if (x.withdrawn) continue;
    const i = idx.get(weekStart(x.submittedAt.slice(0, 10)));
    if (i === undefined) continue;
    rows[i].sent++;
    if (x.viewed) rows[i].viewed++;
    if (x.interviewed) rows[i].interviewed++;
    if (x.hired) rows[i].hired++;
  }
  return rows;
}

/** Period comparison in words a person can read at a glance. */
export function delta(now: number, before: number | null, fmt: (n: number) => string = String): { diff: number; text: string } | null {
  if (before === null) return null;
  const diff = Math.round((now - before) * 100) / 100;
  if (diff === 0) return { diff, text: 'same as the period before' };
  return { diff, text: `${diff > 0 ? 'up' : 'down'} ${fmt(Math.abs(diff))} on the period before` };
}

/* ------------------------------------------------ clients, CAC, LTV, growth */

/**
 * A client is a name on a Received money in row whose category is one of the
 * business's income categories. A refund from a tool lands in the ledger as
 * money in too, but under a cost category like Software, and it is not a
 * client. A blank category counts as income.
 */
function isClientRow(r: LedgerRow, categories: string[]): boolean {
  if (!isIn(r) || r.status !== 'Received' || !r.who.trim()) return false;
  const cat = r.category.trim().toLowerCase();
  return !cat || categories.some((c) => c.toLowerCase() === cat);
}

export interface Client { who: string; channel: string; first: string; revenue: number }

/** Every paying client up to a date, with the channel of their first payment and what they have paid. */
export function clientList(ledger: LedgerRow[], categories: string[], upTo = '9999-12-31'): Client[] {
  const map = new Map<string, Client>();
  const rows = ledger.filter((r) => isClientRow(r, categories) && r.date <= upTo).sort((a, b) => a.date.localeCompare(b.date));
  for (const r of rows) {
    const key = r.who.trim().toLowerCase();
    const c = map.get(key);
    if (c) c.revenue = Math.round((c.revenue + r.amount) * 100) / 100;
    else map.set(key, { who: r.who.trim(), channel: r.channel, first: r.date, revenue: r.amount });
  }
  return [...map.values()];
}

/** Money in that is not from a client, such as a refund. Counted in revenue by the sheet, left out of LTV here. */
export function otherMoneyIn(ledger: LedgerRow[], categories: string[], p: { start: string; end: string }): { amount: number; rows: LedgerRow[] } {
  const rows = ledger.filter((r) => isIn(r) && inPeriod(r.date, p) && !isClientRow(r, categories));
  return { amount: sum(rows), rows };
}

export interface UnitRow {
  channel: string;
  clients: number;
  revenue: number;          // cash received from those clients, ever
  spend: number;            // every Out row on the channel
  cac: number | null;       // spend / clients
  ltv: number | null;       // revenue / clients
  backPerDollar: number | null;   // revenue / spend
}

const unitRow = (channel: string, clients: Client[], spend: number): UnitRow => {
  const revenue = Math.round(clients.reduce((s, c) => s + c.revenue, 0) * 100) / 100;
  const n = clients.length;
  return { channel, clients: n, revenue, spend, cac: n ? spend / n : null, ltv: n ? revenue / n : null, backPerDollar: spend > 0 ? revenue / spend : null };
};

/**
 * CAC and LTV per channel and for everything combined, from the ledger alone.
 * A client belongs to the channel of their first payment. Combined spend is
 * every cost except Overhead, because Overhead is not spent to find clients.
 */
export function unitEconomics(ledger: LedgerRow[], names: string[], categories: string[], upTo = '9999-12-31'): { rows: UnitRow[]; all: UnitRow } {
  const cl = clientList(ledger, categories, upTo);
  const out = ledger.filter((r) => isOut(r) && r.date <= upTo);
  const rows = names.map((ch) => unitRow(ch, cl.filter((c) => c.channel === ch), sum(out.filter((r) => r.channel === ch))));
  return { rows, all: unitRow('All channels', cl, sum(out.filter((r) => r.channel !== OVERHEAD))) };
}

export type GrowthBucket = 'week' | 'month';

export interface GrowthPoint {
  start: string; label: string;
  partial: boolean;            // the bucket that holds today, still filling up
  moneyIn: number; moneyOut: number; profit: number;
  inToDate: number; profitToDate: number;
  meetings: number; proposals: number; deals: number;
  newClients: number; clientsToDate: number;
  cac: number | null; ltv: number | null;   // both to date, at the end of the bucket
}

const bucketKey = (date: string, b: GrowthBucket): string => (b === 'week' ? weekStart(date) : `${date.slice(0, 7)}-01`);
function nextBucket(key: string, b: GrowthBucket): string {
  if (b === 'week') {
    const d = new Date(key + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  }
  const [y, m] = key.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

/**
 * The business over time, one point per week or month, from the first row ever
 * recorded to today. Empty buckets are kept so a quiet month reads as zero.
 * CAC and LTV are "to date" numbers: everything spent, and everything paid, up
 * to the end of that bucket, over every client won by then. That keeps the
 * line steady instead of jumping in a month with no new client.
 */
export function growth(ledger: LedgerRow[], log: StageEvent[], categories: string[], today: string, bucket: GrowthBucket = 'month', max = 60): GrowthPoint[] {
  const entries = [...firstEntries(log).values()];
  const stageDays = (stage: Stage): string[] => entries.filter((per) => per.has(stage)).map((per) => per.get(stage) as string);
  const meetingDays = stageDays('meeting booked'), proposalDays = stageDays('proposal sent'), dealDays = stageDays('closed won');
  const firsts = [ledger.map((r) => r.date).filter(Boolean).sort()[0], [...meetingDays, ...proposalDays, ...dealDays].sort()[0]].filter(Boolean) as string[];
  if (!firsts.length) return [];
  const first = firsts.sort()[0];
  const clients = clientList(ledger, categories, today);
  const years = new Set([first.slice(0, 4), today.slice(0, 4)]).size > 1;
  const label = (k: string): string => {
    const d = new Date(k + 'T12:00:00Z');
    if (bucket === 'week') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return d.toLocaleDateString('en-US', years ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { month: 'short', timeZone: 'UTC' });
  };
  const out: GrowthPoint[] = [];
  let inToDate = 0, outToDate = 0, findSpend = 0, clientCash = 0, clientsToDate = 0;
  const lastKey = bucketKey(today, bucket);
  for (let k = bucketKey(first, bucket); k <= lastKey; k = nextBucket(k, bucket)) {
    const end = nextBucket(k, bucket);
    const within = (d: string) => d >= k && d < end && d <= today;
    const rows = ledger.filter((r) => within(r.date));
    const moneyIn = sum(rows.filter(isIn)), moneyOut = sum(rows.filter(isOut));
    inToDate += moneyIn; outToDate += moneyOut;
    findSpend += sum(rows.filter((r) => isOut(r) && r.channel !== OVERHEAD));
    clientCash += sum(rows.filter((r) => isClientRow(r, categories)));
    const newClients = clients.filter((c) => within(c.first)).length;
    clientsToDate += newClients;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    out.push({
      start: k, label: label(k), partial: k === lastKey,
      moneyIn, moneyOut, profit: r2(moneyIn - moneyOut),
      inToDate: r2(inToDate), profitToDate: r2(inToDate - outToDate),
      meetings: meetingDays.filter(within).length, proposals: proposalDays.filter(within).length, deals: dealDays.filter(within).length,
      newClients, clientsToDate,
      cac: clientsToDate ? r2(findSpend / clientsToDate) : null,
      ltv: clientsToDate ? r2(clientCash / clientsToDate) : null,
    });
  }
  return out.slice(-max);
}

/** The first day the stage log knows about, so a chart can say when counting began. */
export function stageLogStart(log: StageEvent[]): string | null {
  const days = log.map((e) => e.at.slice(0, 10)).filter(Boolean).sort();
  return days[0] ?? null;
}

/* ------------------------------------- upwork, from the retrospective sheet */

export interface UpworkCounts {
  sent: number; viewed: number; replies: number; hired: number;
  viewRate: Rate; replyRate: Rate; conversionRate: Rate; hireRate: Rate; replyToHire: Rate;
  thin: boolean;
}

/**
 * The same Upwork counts and rates, from the day by day numbers the
 * retrospective sheet keeps. Used when the application list is an old export,
 * so the screen still shows the current period.
 */
export function upworkFromDays(days: RetroDay[], p: { start: string; end: string }): UpworkCounts {
  const rows = days.filter((d) => inPeriod(d.date, p));
  const add = (k: 'uw_apps' | 'uw_viewed' | 'uw_replied' | 'uw_hired') => rows.reduce((s, d) => s + (d[k] ?? 0), 0);
  const sent = add('uw_apps'), viewed = add('uw_viewed'), replies = add('uw_replied'), hired = add('uw_hired');
  return {
    sent, viewed, replies, hired,
    viewRate: upRate(viewed, sent), replyRate: upRate(replies, sent), conversionRate: upRate(replies, viewed),
    hireRate: upRate(hired, sent), replyToHire: upRate(hired, replies), thin: sent < THIN_SAMPLE,
  };
}

export function upworkWeeklyFromDays(days: RetroDay[], today: string, n = 12): { week: string; sent: number; viewed: number; interviewed: number; hired: number }[] {
  const weeks = lastWeeks(today, n);
  const idx = new Map(weeks.map((w, i) => [w, i]));
  const rows = weeks.map((week) => ({ week, sent: 0, viewed: 0, interviewed: 0, hired: 0 }));
  for (const d of days) {
    const i = idx.get(weekStart(d.date));
    if (i === undefined) continue;
    rows[i].sent += d.uw_apps ?? 0;
    rows[i].viewed += d.uw_viewed ?? 0;
    rows[i].interviewed += d.uw_replied ?? 0;
    rows[i].hired += d.uw_hired ?? 0;
  }
  return rows;
}

/** Money spent on one channel in a period, from the ledger. */
export function channelSpend(ledger: LedgerRow[], channel: string, p: { start: string; end: string }): number {
  return sum(ledger.filter((r) => isOut(r) && r.channel.toLowerCase() === channel.toLowerCase() && inPeriod(r.date, p)));
}

/** Drops the empty buckets at the start of a series, so a chart begins where the data begins. */
export function trimLeading<T>(rows: T[], hasData: (r: T) => boolean): T[] {
  const i = rows.findIndex(hasData);
  return i <= 0 ? rows : rows.slice(i);
}

/* ------------------------------------------------------------------ newsletter */

/**
 * Beehiiv's word for each sign up decides how it is counted. `active` is a
 * subscriber today. `inactive` signed up and then left. The rest of the real
 * ones (paused, needs attention) signed up and are neither. A sign up that was
 * never confirmed (pending, validating, invalid) is not counted anywhere.
 */
const isSubscriber = (s: NewsletterSub) => s.status === 'active';
const hasLeft = (s: NewsletterSub) => s.status === 'inactive';
const signedUp = (s: NewsletterSub) => ['active', 'inactive', 'paused', 'needs_attention'].includes(s.status);

/** "linkedin / audit", "linkedin" when there is no campaign, "direct" when there is no source at all. */
export function sourceName(source: string, campaign: string): string {
  const a = source.trim().toLowerCase();
  const b = campaign.trim().toLowerCase();
  if (a && b) return `${a} / ${b}`;
  return a || b || 'direct';
}

export interface NewsletterNow {
  active: number;   // subscribed today
  left: number;     // signed up once, not subscribed any more. Beehiiv gives no day for this.
}

export function newsletterNow(d: NewsletterData): NewsletterNow {
  return { active: d.subs.filter(isSubscriber).length, left: d.subs.filter(hasLeft).length };
}

export interface NewsletterPeriod {
  signUps: number;
  signUpsBefore: number | null;   // the period before, null for all time
  leftSince: number;              // of this period's sign ups, how many have left
  sources: { name: string; count: number }[];
}

export function newsletterPeriod(d: NewsletterData, p: { start: string; end: string; compareStart?: string; compareEnd?: string }): NewsletterPeriod {
  const real = d.subs.filter(signedUp);
  const rows = real.filter((s) => inPeriod(s.date, p));
  const by = new Map<string, number>();
  for (const s of rows) {
    const name = sourceName(s.source, s.campaign);
    by.set(name, (by.get(name) ?? 0) + 1);
  }
  const before = p.compareStart && p.compareEnd ? { start: p.compareStart, end: p.compareEnd } : null;
  return {
    signUps: rows.length,
    signUpsBefore: before ? real.filter((s) => inPeriod(s.date, before)).length : null,
    leftSince: rows.filter(hasLeft).length,
    sources: [...by.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

export interface NewsletterWeek { week: string; added: number; total: number }

/**
 * Today's subscribers, added up by the week they signed up. People who left
 * are not drawn, because Beehiiv does not say when they left, so the last
 * point always equals the number of subscribers today. At least `minWeeks`
 * weeks are shown, so a young list still reads as a line.
 */
export function newsletterWeeks(d: NewsletterData, today: string, minWeeks = 8): NewsletterWeek[] {
  const subs = d.subs.filter(isSubscriber);
  const end = weekStart(today);
  const first = subs.reduce((min, s) => (s.date < min ? s.date : min), today);
  const span = Math.round(daysBetween(weekStart(first), end) / 7) + 1;
  const n = Math.max(minWeeks, span);
  const added = new Map<string, number>();
  for (const s of subs) {
    const w = weekStart(s.date > today ? today : s.date);
    added.set(w, (added.get(w) ?? 0) + 1);
  }
  let total = 0;
  return Array.from({ length: n }, (_, i) => {
    const week = addDays(end, -7 * (n - 1 - i));
    const a = added.get(week) ?? 0;
    total += a;
    return { week, added: a, total };
  });
}

/**
 * An open or click rate over every email sent. Under 10 emails it is a
 * fraction, by the sample size rule. From 10 on it is the percentage Beehiiv
 * reports. Beehiiv's pages do not say whether that number is written as 0.54
 * or as 54, so it is compared with the counts: whichever reading sits closer
 * to `part / sent` is the one used. Nothing is ever invented: with no counts
 * and no reported rate the answer is null and the tile is not drawn.
 */
export function newsletterRate(reported: number | null, part: number, sent: number): Rate | null {
  if (sent <= 0) return reported === null ? null : rate(0, 0);
  const r = rate(part, sent);
  if (r.pct === null || reported === null) return r;
  const own = part / sent;
  const asPercent = reported > 1 || Math.abs(reported - own * 100) < Math.abs(reported - own);
  return { ...r, pct: asPercent ? reported : reported * 100 };
}

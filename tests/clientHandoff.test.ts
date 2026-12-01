import { describe, expect, it } from 'vitest';
import { carryOver, sameClient } from '@/lib/sources/clientHandoff';

const card = (id: string, company: string, email = '') => ({
  id, name: id,
  custom_fields: [
    { id: 'c', name: 'Company', type: 'short_text', value: company },
    { id: 'e', name: 'Email', type: 'email', value: email },
  ],
});

describe('sameClient', () => {
  const cards = [card('a', 'Acme Store LLC', 'owner@acme.test'), card('b', 'Other Co')];
  it('finds the client by company, ignoring case and punctuation', () => {
    expect(sameClient(cards, 'acme store, llc', '')?.id).toBe('a');
  });
  it('falls back to the email', () => {
    expect(sameClient(cards, '', 'Owner@Acme.test')?.id).toBe('a');
  });
  it('returns nothing for a new business', () => {
    expect(sameClient(cards, 'New Brand', 'x@new.test')).toBeUndefined();
  });
});

describe('sameClient, loose spelling', () => {
  const cards = [card('galo', 'GALO Masonry Inc (GALO Built)'), card('aps', 'APS Window & Gutter Cleaning'), card('x', 'Xtra Goods LLC')];
  it('ignores LLC and punctuation', () => {
    expect(sameClient(cards, 'xtra goods', '')?.id).toBe('x');
  });
  it('finds a short name inside the full one', () => {
    expect(sameClient(cards, 'GALO Built', '')?.id).toBe('galo');
    expect(sameClient(cards, 'APS Window & Gutter', '')?.id).toBe('aps');
  });
  it('falls back to the person name when Company is empty', () => {
    expect(sameClient([{ ...card('p', ''), name: 'Gerry Alvarado' }], '', '', 'gerry alvarado')?.id).toBe('p');
  });
  it('never guesses when two cards could match', () => {
    expect(sameClient([card('a', 'Blue Shop One'), card('b', 'Blue Shop Two')], 'Blue Shop', '')).toBeUndefined();
  });
});

describe('carryOver, company facts on a repeat deal', () => {
  const opts = [{ id: 'up', name: 'Upwork', orderindex: 0 }, { id: 'ce', name: 'Cold email', orderindex: 1 }];
  const deal = (vals: Record<string, unknown>) => ({
    id: 'd', name: 'd',
    custom_fields: [
      { id: 'c', name: 'Company', type: 'short_text', value: vals.Company },
      { id: 'w', name: 'Website', type: 'url', value: vals.Website },
      { id: 's', name: 'Source', type: 'drop_down', value: vals.Source, type_config: { options: opts } },
      { id: 'v', name: 'Deal value', type: 'currency', value: vals.DealValue },
    ],
  });
  it('fills only empty company fields and turns a dropdown index into the option id', () => {
    const prev = deal({ Company: 'Acme', Website: 'https://acme.test', Source: 0, DealValue: '500' });
    const next = deal({ Company: 'Acme LLC' });
    expect(carryOver(prev, next)).toEqual([{ id: 'w', value: 'https://acme.test' }, { id: 's', value: 'up' }]);
  });
  it('never copies project facts like Deal value', () => {
    const prev = deal({ DealValue: '500' });
    expect(carryOver(prev, deal({}))).toEqual([]);
  });
});

describe('carryOver, several earlier deals', () => {
  const d = (id: string, website?: string) => ({ id, name: id, custom_fields: [{ id: 'w', name: 'Website', type: 'url', value: website }] });
  it('takes a field from an older deal when the newest one lacks it', () => {
    expect(carryOver([d('new'), d('old', 'https://acme.test')], d('next'))).toEqual([{ id: 'w', value: 'https://acme.test' }]);
  });
});

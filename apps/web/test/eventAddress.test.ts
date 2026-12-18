import { describe, expect, it } from 'vitest';
import { suggestSlug } from '../src/admin/EventPanel.tsx';
import { boardUrl, eventKey, parseCode, squadQrUrl } from '../src/lib/qr.ts';

describe('event addresses', () => {
  it('suggests a public address from the name and year', () => {
    expect(suggestSlug("Slayin' Clays", '2027-04-10')).toBe('slayin-clays-2027');
    expect(suggestSlug('Spring Shoot 2027', '2027-03-01')).toBe('spring-shoot-2027');
    expect(suggestSlug('', null)).toBe('my-shoot');
  });
  it('uses the public address when set, else the event id', () => {
    expect(eventKey({ id: 'abc', publicSlug: 'slayin-2027' })).toBe('slayin-2027');
    expect(eventKey({ id: 'abc', publicSlug: null })).toBe('abc');
    expect(boardUrl('https://app.birdlinescoring.com', 'slayin-2027')).toBe('https://app.birdlinescoring.com/e/slayin-2027/board');
  });
  it('squad-card QR codes carry the event, and scorers still read the squad token from them', () => {
    const url = squadQrUrl('https://app.birdlinescoring.com', 'k9x2-squad', 'slayin-2027');
    expect(url).toBe('https://app.birdlinescoring.com/e/slayin-2027/me/k9x2-squad');
    expect(parseCode(url, 'squad')).toBe('k9x2-squad');
    expect(parseCode('https://app.birdlinescoring.com/me/old-card', 'squad')).toBe('old-card');
  });
});

import { eventAddressFrom } from '../src/pages/HomePage.tsx';
describe('front page event box', () => {
  it('accepts an address, a path or a pasted link', () => {
    expect(eventAddressFrom('slayin-2027')).toBe('slayin-2027');
    expect(eventAddressFrom(' Slayin-2027 ')).toBe('slayin-2027');
    expect(eventAddressFrom('/e/slayin-2027/board')).toBe('slayin-2027');
    expect(eventAddressFrom('https://app.birdlinescoring.com/e/slayin-2027/me/k9x2')).toBe('slayin-2027');
    expect(eventAddressFrom('not valid!')).toBeNull();
    expect(eventAddressFrom('')).toBeNull();
  });
});

import { otherCode, stationQrUrl, volunteerQrUrl } from '../src/lib/qr.ts';
describe('volunteer sign-in code', () => {
  const site = 'https://app.birdlinescoring.com';
  it('reads the code back from the sheet\'s QR', () => {
    expect(parseCode(volunteerQrUrl(site, 'aB3_-x'), 'join')).toBe('aB3_-x');
  });
  it('is only ever scanned: bare text and other codes are not sign-in codes', () => {
    expect(parseCode('station-1', 'join')).toBeNull();
    expect(parseCode(stationQrUrl(site, 'st1'), 'join')).toBeNull();
    expect(parseCode(volunteerQrUrl(site, 'abc'), 'station')).toBeNull();
    expect(parseCode(volunteerQrUrl(site, 'abc'), 'squad')).toBeNull();
  });
  it('says what a wrong code is', () => {
    expect(otherCode(stationQrUrl(site, 'st1'), 'join')).toBe('station');
    expect(otherCode(squadQrUrl(site, 'sq1', 'x'), 'join')).toBe('squad');
    expect(otherCode(volunteerQrUrl(site, 'abc'), 'station')).toBe('join');
    expect(otherCode('https://example.com/', 'join')).toBeNull();
    expect(otherCode('station-1', 'squad')).toBeNull();
  });
});

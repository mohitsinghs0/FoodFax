import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRequestAddressWhatsAppUrl,
  formatAddressSummary,
  formatNominatimResult,
  mergeRecentLocations,
  sanitizeSavedAddresses,
} from './addressService.ts';

test('formatAddressSummary combines flat, building/street, and locality cleanly', () => {
  const full = formatAddressSummary({
    flatNumber: 'A-606',
    buildingStreet: 'Opp Seven Square Academy',
    area: 'Naigaon East',
    fullAddress: 'Naigaon East, Vasai-Virar, Maharashtra, India',
  });
  assert.equal(full, 'A-606, Opp Seven Square Academy, Naigaon East, Vasai-Virar, Maharashtra, India');

  const short = formatAddressSummary({
    flatNumber: 'B-12',
    buildingStreet: '',
    area: 'Vasai West',
    fullAddress: '',
  });
  assert.equal(short, 'B-12, Vasai West');
});

test('sanitizeSavedAddresses keeps valid addresses and defaults missing labels safely', () => {
  const cleaned = sanitizeSavedAddresses([
    null,
    {},
    {
      id: 'addr_1',
      flatNumber: 'A-606',
      area: 'Naigaon East',
      fullAddress: 'Naigaon East, Vasai-Virar',
      city: 'Vasai-Virar',
      latitude: '19.3515',
      longitude: '72.8525',
      receiverName: 'Mohit Singh',
      receiverPhone: '8652872732',
      isDefault: true,
    },
  ]);

  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].label, 'Home');
  assert.equal(cleaned[0].latitude, 19.3515);
  assert.equal(cleaned[0].isDefault, true);
  assert.equal(cleaned[0].useAccountDetails, true);
});

test('mergeRecentLocations deduplicates nearby repeats and caps list at 5 entries', () => {
  const base = Array.from({ length: 5 }, (_, idx) => ({
    id: `rec_${idx}`,
    area: `Area ${idx}`,
    fullAddress: `Area ${idx}, Vasai-Virar`,
    city: 'Vasai-Virar',
    latitude: 19.35 + idx * 0.01,
    longitude: 72.85 + idx * 0.01,
    searchedAt: '2026-12-20T10:00:00Z',
  }));

  const updated = mergeRecentLocations(base, {
    area: 'area 2',
    fullAddress: 'Area 2, Vasai-Virar',
    city: 'Vasai-Virar',
    latitude: 19.3702,
    longitude: 72.8701,
  });

  assert.equal(updated.length, 5);
  assert.equal(updated[0].area, 'area 2');

  const withSixth = mergeRecentLocations(updated, {
    area: 'New Area',
    fullAddress: 'New Area, Thane',
    city: 'Thane',
    latitude: 19.2183,
    longitude: 72.9781,
  });
  assert.equal(withSixth.length, 5);
  assert.equal(withSixth[0].area, 'New Area');
});

test('formatNominatimResult parses valid Indian address response and rejects invalid coords', () => {
  const parsed = formatNominatimResult({
    place_id: 12345,
    lat: '19.3515',
    lon: '72.8525',
    display_name: 'Naigaon East, Vasai-Virar, Maharashtra, 401208, India',
    address: {
      suburb: 'Naigaon East',
      city: 'Vasai-Virar',
      postcode: '401208',
    },
  });

  assert.ok(parsed);
  assert.equal(parsed.area, 'Naigaon East');
  assert.equal(parsed.city, 'Vasai-Virar');
  assert.equal(parsed.pincode, '401208');
  assert.equal(parsed.latitude, 19.3515);

  assert.equal(formatNominatimResult({ lat: 'abc', lon: '72.85' }), null);
});

test('buildRequestAddressWhatsAppUrl encodes FoodFax request message', () => {
  const url = buildRequestAddressWhatsAppUrl('Mohit');
  assert.ok(url.startsWith('https://wa.me/?text='));
  assert.ok(decodeURIComponent(url).includes('Mohit'));
  assert.ok(decodeURIComponent(url).includes('FoodFax'));
});

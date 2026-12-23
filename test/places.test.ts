import { describe, expect, it } from 'vitest';
import { readPlaces } from '../src/core/places.ts';

const at = (properties: object, coordinates = [10.75, 59.91]) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } });
const read = (q: string, ...features: object[]) => readPlaces({ features }, q);
const NO = { country: 'Norge', countrycode: 'NO' };

describe('addresses', () => {
  it('writes a house the way people there do', () => {
    expect(read('storgata 12', at({ type: 'house', osm_key: 'place', street: 'Storgata', housenumber: '12B', postcode: '0184', city: 'Oslo', ...NO }))).toEqual([
      { title: 'Storgata 12B', detail: '0184 Oslo, Norge', place: 'Storgata 12B, 0184 Oslo, Norge', geo: [59.91, 10.75] },
    ]);
    const one = (p: object) => read('10', at({ type: 'house', housenumber: '10', ...p }))[0].place;
    expect(one({ street: 'Downing Street', postcode: 'SW1A 2AA', city: 'London', country: 'United Kingdom', countrycode: 'GB' })).toBe('10 Downing Street, London SW1A 2AA, United Kingdom');
    expect(one({ street: 'Main Street', postcode: '62701', city: 'Springfield', state: 'Illinois', country: 'United States', countrycode: 'US' })).toBe('10 Main Street, Springfield, Illinois 62701, United States');
    expect(one({ street: 'Rue de Rivoli', postcode: '75004', city: 'Paris', country: 'France', countrycode: 'FR' })).toBe('10 Rue de Rivoli, 75004 Paris, France');
  });
  it('puts the address of a named place on a second line', () => {
    expect(read('operaen', at({ type: 'house', name: 'Operahuset', street: 'Kirsten Flagstads plass', housenumber: '1', postcode: '0150', city: 'Oslo', ...NO }))[0].place).toBe('Operahuset\nKirsten Flagstads plass 1, 0150 Oslo, Norge');
    expect(read('bergen', at({ type: 'city', osm_key: 'place', name: 'Bergen', state: 'Vestland', ...NO }))[0].place).toBe('Bergen\nVestland, Norge');
  });
  it('keeps a house number the map does not know, and then does not point at the middle of the street', () => {
    const road = (name: string, postcode = '0184') => at({ type: 'street', osm_key: 'highway', name, postcode, city: 'Oslo', ...NO });
    expect(read('Storgata 212 b, oslo', road('Storgata'))[0]).toMatchObject({ title: 'Storgata 212B', geo: null });
    expect(read('storgata 14 oslo', road('Storgata'))[0].title).toBe('Storgata 14');
    expect(read('Storgata 0184', road('Storgata'))[0]).toMatchObject({ title: 'Storgata', geo: [59.91, 10.75] });
    expect(read('17. mai gate', road('17. mai gate'))[0].title).toBe('17. mai gate');
    expect(read('17. mai gate 3', road('17. mai gate'))[0].title).toBe('17. mai gate 3');
  });
  it('says nothing twice, and gets over answers that make no sense', () => {
    const shop = at({ type: 'house', name: 'Bakeriet', city: 'Moss', ...NO });
    expect(read('bakeriet', shop, shop)).toHaveLength(1);
    expect(read('x', at({}), { properties: { name: 'Nowhere' } })).toEqual([]);
    expect(readPlaces(null, 'x')).toEqual([]);
    expect(readPlaces({ features: Array.from({ length: 9 }, (_, i) => at({ name: `Place ${i}` })) }, 'place')).toHaveLength(6);
  });
});

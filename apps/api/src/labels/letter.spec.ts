import { letter } from './labels.service';

describe('letra do ambiente', () => {
  it('A..Z e depois AA, AB', () => {
    expect([0, 1, 2, 25, 26, 27, 51, 52].map(letter)).toEqual(['A', 'B', 'C', 'Z', 'AA', 'AB', 'AZ', 'BA']);
  });
});

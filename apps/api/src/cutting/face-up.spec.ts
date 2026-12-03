import { faceUp } from './face-up';

describe('faceUp (face que vai para cima na CNC)', () => {
  it('face A é a principal; só a face B vira a peça', () => {
    expect(faceUp(null)).toBe('A');
    expect(faceUp({})).toBe('A');
    expect(faceUp({ A: [{ t: 'F1' }] })).toBe('A');
    expect(faceUp({ A: [{ t: 'F1' }], B: [{ t: 'F1' }] })).toBe('A');
    expect(faceUp({ A: [], B: [{ t: 'F1' }] })).toBe('B');
    expect(faceUp({ B: [{ t: 'F1' }], C: [{ t: 'F1' }] })).toBe('B');
    expect(faceUp({ C: [{ t: 'F1' }] })).toBe('A');
  });
});

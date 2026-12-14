import { describe, expect, it } from 'vitest';
import { genderNameColor } from './genderNameColor';

describe('genderNameColor', () => {
  it('uses the gender name colors and leaves unknown values unchanged', () => {
    expect(genderNameColor('male')).toBe('var(--gender-male-name)');
    expect(genderNameColor('FEMALE')).toBe('var(--gender-female-name)');
    expect(genderNameColor(null)).toBeUndefined();
    expect(genderNameColor('other')).toBeUndefined();
  });
});

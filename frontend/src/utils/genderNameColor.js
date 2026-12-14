export function genderNameColor(gender) {
  if (gender?.toLowerCase() === 'male') return 'var(--gender-male-name)';
  if (gender?.toLowerCase() === 'female') return 'var(--gender-female-name)';
  return undefined;
}

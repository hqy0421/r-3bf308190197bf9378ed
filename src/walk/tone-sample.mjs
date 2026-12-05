export function cueTone(frequency, seconds) {
  const pulse = seconds % 4;
  if (pulse >= 0.24) return 0;
  const envelope = Math.min(1, pulse * 40, (0.24 - pulse) * 40);
  return envelope * Math.sin(2 * Math.PI * frequency * seconds);
}

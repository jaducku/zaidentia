/** A unique suffix for names the tests create, so reruns never collide with earlier data. */
export const uniq = () =>
  `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`.toUpperCase();

/** A Korean business registration number with a valid check digit, distinct per call. */
let bizSeq = 0;
export function bizRegNo(): string {
  const seed = (Date.now() * 100 + bizSeq++) % 900_000_000;
  const digits = String(100_000_000 + seed)
    .slice(0, 9)
    .split('')
    .map(Number);
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = digits.reduce((acc, d, i) => acc + d * w[i]!, 0);
  sum += Math.floor((digits[8]! * 5) / 10);
  return `${digits.join('')}${(10 - (sum % 10)) % 10}`;
}

/** ISO 8601 with offset, `days` from now. */
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

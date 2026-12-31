/**
 * The indices 0..length-1 in random order (Fisher-Yates).
 *
 * Used to show the options of a question in a new order on every review, so
 * that what gets remembered is the answer and not its position.
 */
export function shuffledIndices(length: number, random: () => number = Math.random): number[] {
  const indices = Array.from({ length }, (_, index) => index);
  for (let last = length - 1; last > 0; last--) {
    const pick = Math.floor(random() * (last + 1));
    [indices[last], indices[pick]] = [indices[pick], indices[last]];
  }
  return indices;
}

export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const pointInside = (point, { center, radius }) => distance(point, center) <= radius;

export function finitePoint(point) {
  return !!point && typeof point === "object" && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function inMap(point, bounds) {
  return finitePoint(point) && point.x >= 0 && point.y >= 0 && point.x <= bounds.width && point.y <= bounds.height;
}

export function projectSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  const nearest = { x: start.x + fraction * dx, y: start.y + fraction * dy };
  return { fraction, nearest, distance: distance(point, nearest) };
}

import { makeLayer } from "../catalog/pack.mjs";

function stroke(context, points) {
  context.beginPath();
  points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
  context.stroke();
}

function dot(context, x, y, radius, fill, border) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = fill;
  context.fill();
  if (border) {
    context.strokeStyle = border;
    context.stroke();
  }
}

export function drawMap(canvas, session, draft = null) {
  const context = canvas.getContext("2d");
  const { pack, cursor } = session;
  const palette = makeLayer(pack, session.layerId);
  const { width, height } = canvas;
  const margin = 23;
  const scale = Math.min((width - margin * 2) / pack.bounds.width, (height - margin * 2) / pack.bounds.height);
  const x0 = (width - pack.bounds.width * scale) / 2;
  const y0 = (height - pack.bounds.height * scale) / 2;
  const xy = point => [x0 + point.x * scale, y0 + point.y * scale];

  context.fillStyle = palette.land;
  context.fillRect(0, 0, width, height);
  context.strokeStyle = palette.grid;
  context.lineWidth = 1;
  const gridSize = Math.max(5, pack.bounds.width / 20);
  for (let x = 0; x <= pack.bounds.width; x += gridSize) {
    stroke(context, [xy({x, y: 0}), xy({x, y: pack.bounds.height})]);
  }
  for (let y = 0; y <= pack.bounds.height; y += gridSize) {
    stroke(context, [xy({x: 0, y}), xy({x: pack.bounds.width, y})]);
  }
  if (pack.id === "tidal-pier") {
    context.fillStyle = "#98c7c765";
    context.beginPath();
    [[0, 0], [1, 0], [1, .16], [.73, .25], [.52, .2], [.30, .37], [0, .32]].forEach(([x, y], index) => {
      if (index) context.lineTo(x * width, y * height);
      else context.moveTo(x * width, y * height);
    });
    context.fill();
  }
  for (const leg of pack.legs) {
    context.strokeStyle = cursor?.legId === leg.id ? "#965a2f" : palette.ink;
    context.lineWidth = cursor?.legId === leg.id ? 9 : 4;
    context.lineCap = "round";
    stroke(context, [xy(session.place(leg.from)), xy(session.place(leg.to))]);
  }
  // 当前禁行的有向来路：红色虚线叠在路段上，箭头指向被禁方向，并标注“禁行”。
  for (const ref of session.directions?.blocked ?? []) {
    const leg = pack.legs.find(item => item.id === ref.legId);
    if (!leg) continue;
    const from = xy(session.place(ref.direction === 1 ? leg.from : leg.to));
    const to = xy(session.place(ref.direction === 1 ? leg.to : leg.from));
    context.save();
    context.strokeStyle = "#c0392b";
    context.lineWidth = 3.5;
    context.setLineDash([11, 8]);
    context.lineCap = "round";
    stroke(context, [from, to]);
    context.setLineDash([]);
    const mid = { x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2 };
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const tip = { x: mid.x + Math.cos(angle) * 16, y: mid.y + Math.sin(angle) * 16 };
    const back = { x: mid.x - Math.cos(angle) * 12, y: mid.y - Math.sin(angle) * 12 };
    context.lineWidth = 3;
    stroke(context, [[tip[0], tip[1]], [back[0] + Math.cos(angle + 0.5) * 12, back[1] + Math.sin(angle + 0.5) * 12]]);
    stroke(context, [[tip[0], tip[1]], [back[0] + Math.cos(angle - 0.5) * 12, back[1] + Math.sin(angle - 0.5) * 12]]);
    context.font = "bold 17px system-ui";
    const label = "禁行";
    const textWidth = context.measureText(label).width;
    const labelX = Math.min(mid.x + 10, width - textWidth - 12);
    const labelY = Math.max(mid.y - 10, 18);
    context.fillStyle = "#fff5f2";
    context.fillRect(labelX - 5, labelY - 15, textWidth + 10, 22);
    context.fillStyle = "#b3261e";
    context.fillText(label, labelX, labelY);
    context.restore();
  }
  for (const stop of pack.stops) {
    context.lineWidth = 2;
    dot(context, ...xy(stop.center), stop.radius * scale, "#eff8f380", "#39715a");
    if (stop.legId === cursor?.legId || !cursor) {
      const [x, y] = xy(stop.center);
      context.font = "20px system-ui";
      context.fillStyle = "#204d3f";
      context.fillText(stop.title, Math.min(x + 13, width - 175), y - stop.radius * scale - 8, 163);
    }
  }
  for (const place of pack.places) {
    const [x, y] = xy(place);
    dot(context, x, y, 7, palette.ink);
    context.font = "bold 22px system-ui";
    context.fillStyle = "#1a3d32";
    context.fillText(place.title, Math.min(x + 9, width - 145), y + 25, 135);
  }
  if (draft) {
    context.setLineDash([8, 7]);
    dot(context, ...xy(draft.center), draft.radius * scale, "#fff5bf44", "#b46b0a");
    context.setLineDash([]);
  }
  if (cursor) {
    context.lineWidth = 3;
    dot(context, ...xy(cursor), 11, "#c05f22", "#fffdf2");
  }
  context.font = "17px system-ui";
  context.fillStyle = "#2a4a40";
  context.fillText("北 ↑    方向键移动", 26, 37);
}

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

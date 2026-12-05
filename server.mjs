import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const types = {".html":"text/html; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8"};
const root = fileURLToPath(new URL(process.argv.includes("--dist") ? "./dist/" : "./", import.meta.url));
const port = Number(process.env.PORT || 4173);

const server = createServer((request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  const asset = path === "/" ? "index.html" : path.slice(1);
  if (!["index.html", "styles.css"].includes(asset) && !/^src\/(?:[a-z][a-z-]*\/)*[a-z][a-z-]*\.mjs$/.test(asset)) {
    response.writeHead(404).end();
    return;
  }
  const file = join(root, asset);
  try {
    const entry = statSync(file);
    if (!entry.isFile()) throw new Error("asset");
    response.writeHead(200, {"Content-Type": types[extname(asset)], "Content-Length": entry.size});
    if (request.method === "HEAD") response.end();
    else createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log("StoryRoute listening on 127.0.0.1:" + server.address().port);
});

import { cp, mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });
for (const asset of ["index.html", "styles.css", "src"]) {
  await cp(asset, "dist/" + asset, { recursive: true });
}
console.log("Built StoryRoute in dist/");

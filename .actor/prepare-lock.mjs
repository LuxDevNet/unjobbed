import { readFileSync, writeFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const name = "@agnamo/craw";
if (pkg.dependencies[name] || lock.packages["node_modules/" + name] ||
    Object.keys(lock.packages).some((p) => p.startsWith("../")) ||
    !pkg.peerDependenciesMeta[name]?.optional || !lock.packages[""].peerDependenciesMeta[name]?.optional) {
  throw new Error("Store candidate must not have a mandatory or linked Craw host");
}
for (const p of [pkg, lock.packages[""]]) {
  delete p.peerDependencies[name];
  delete p.peerDependenciesMeta[name];
}
pkg.private = true;
writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
writeFileSync("package-lock.json", JSON.stringify(lock, null, 2) + "\n");

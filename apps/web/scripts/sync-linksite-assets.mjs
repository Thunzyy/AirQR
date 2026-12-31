import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const distRoot = path.resolve(appRoot, "dist");
const bundledWeb = path.resolve(appRoot, "..", "flutter", "assets", "web");
const standaloneAssets = [
  {
    filename: "airqr-encoder-linksite.html",
    targetDirs: [
      path.resolve(appRoot, "public", "linksites"),
      path.resolve(distRoot, "linksites"),
    ],
    logPrefix: "linksite",
  },
  {
    filename: "airqr-portable.html",
    targetDirs: [
      path.resolve(appRoot, "public"),
      distRoot,
      bundledWeb,
    ],
    logPrefix: "singlefile",
  },
];

async function getStatOrNull(filePath) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

async function filesDiffer(sourceFile, targetFile, sourceStat, targetStat) {
  if (!targetStat || sourceStat.size !== targetStat.size) {
    return true;
  }

  const [sourceBuffer, targetBuffer] = await Promise.all([
    fs.readFile(sourceFile),
    fs.readFile(targetFile),
  ]);

  return !sourceBuffer.equals(targetBuffer);
}

// The single-file builder writes the version before the inline CSS.
async function portableVersion(file) {
  const handle = await fs.open(file, "r");
  try {
    const header = Buffer.alloc(2048);
    await handle.read(header);
    return header.toString().match(/<meta name="application-version" content="([^"]+)"/)?.[1];
  } finally {
    await handle.close();
  }
}

async function syncStandaloneAsset({ filename, targetDirs, logPrefix }) {
  let sourceFile = path.resolve(
    appRoot,
    "..",
    "..",
    "dist",
    "web-singlefile",
    filename,
  );
  let sourceStat = await getStatOrNull(sourceFile);
  if (filename === "airqr-portable.html") {
    // A clean checkout may only have the versioned Flutter bundle. An old
    // generated file must not replace it when starting the web dev server.
    const version = (await fs.readFile(path.join(appRoot, "../../VERSION"), "utf8")).trim();
    if (!sourceStat || (await portableVersion(sourceFile)) !== version) {
      const bundled = path.join(bundledWeb, filename);
      const bundledStat = await getStatOrNull(bundled);
      if (bundledStat && (await portableVersion(bundled)) === version) {
        sourceFile = bundled;
        sourceStat = bundledStat;
      }
    }
  }

  if (!sourceStat) {
    let keptExisting = false;
    for (const targetDir of targetDirs) {
      const targetFile = path.resolve(targetDir, filename);
      const targetStat = await getStatOrNull(targetFile);
      if (targetStat) {
        keptExisting = true;
        console.warn(
          `[${logPrefix}] Source missing, keeping existing asset: ${path.relative(appRoot, targetFile)}`,
        );
      }
    }

    if (!keptExisting) {
      console.warn(
        `[${logPrefix}] Source missing and no fallback asset found for ${filename}`,
      );
    }
    return;
  }

  await Promise.all(
    targetDirs.map(async (targetDir) => {
      const targetFile = path.resolve(targetDir, filename);
      if (targetFile === sourceFile) return;
      const targetStat = await getStatOrNull(targetFile);
      const shouldCopy = await filesDiffer(
        sourceFile,
        targetFile,
        sourceStat,
        targetStat,
      );

      if (!shouldCopy) {
        console.log(
          `[${logPrefix}] Up to date: ${path.relative(appRoot, targetFile)}`,
        );
        return;
      }

      await fs.mkdir(targetDir, { recursive: true });
      await fs.copyFile(sourceFile, targetFile);
      console.log(
        `[${logPrefix}] Synced ${path.relative(appRoot, sourceFile)} -> ${path.relative(appRoot, targetFile)}`,
      );
    }),
  );
}

async function main() {
  await Promise.all(standaloneAssets.map((asset) => syncStandaloneAsset(asset)));
}

main().catch((error) => {
  console.error("[standalone] Failed to sync standalone assets", error);
  process.exitCode = 1;
});

import fs from "fs";
import path from "path";
import zlib from "zlib";

export type PackagedFileCategory = "source" | "config" | "manifest" | "asset";

export interface PackagedFileEntry {
  path: string;
  category: PackagedFileCategory;
  sizeBytes: number;
  isBinary: boolean;
  buffer: Buffer;
  content?: string;
}

const EXCLUDED_DIRS = new Set([
  "node_modules",
  "dist",
  ".git",
  ".next",
  ".cache",
  ".aistudio",
]);

const EXCLUDED_FILES = new Set([
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
  "bun.lock",
  "package-lock.json",
  ".DS_Store",
]);

const BINARY_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".ico",
  ".mp4",
  ".webm",
  ".woff",
  ".woff2",
  ".ttf",
  ".zip",
]);

const CONFIG_FILES = new Set([
  "package.json",
  "tsconfig.json",
  "vite.config.ts",
  ".env.example",
  ".gitignore",
  "build.gradle.kts",
  "settings.gradle.kts",
  "gradle.properties",
  "gradle-wrapper.properties",
  "proguard-rules.pro",
  "gradlew",
  "gradlew.bat",
]);

const MANIFEST_FILES = new Set([
  "metadata.json",
  "manifest.json",
  "manifest.webmanifest",
  "AndroidManifest.xml",
  "accessibility_service_config.xml",
]);

// Precomputed IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function classifyFile(relPath: string, isBinary: boolean): PackagedFileCategory {
  const base = path.posix.basename(relPath);
  if (MANIFEST_FILES.has(base) || base.endsWith(".xml")) return "manifest";
  if (
    CONFIG_FILES.has(base) ||
    base.endsWith(".gradle.kts") ||
    base.endsWith(".properties") ||
    base.endsWith(".pro")
  ) {
    return "config";
  }
  if (isBinary) return "asset";
  return "source";
}

function categorySortOrder(category: PackagedFileCategory): number {
  if (category === "manifest") return 0;
  if (category === "config") return 1;
  if (category === "source") return 2;
  return 3;
}

export function collectProjectFiles(rootDir: string): PackagedFileEntry[] {
  const entries: PackagedFileEntry[] = [];

  const walk = (currentDir: string) => {
    const dirItems = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const item of dirItems) {
      if (item.isDirectory()) {
        if (EXCLUDED_DIRS.has(item.name)) continue;
        walk(path.join(currentDir, item.name));
        continue;
      }

      if (!item.isFile()) continue;
      if (EXCLUDED_FILES.has(item.name) || item.name.endsWith(".zip")) continue;

      const fullPath = path.join(currentDir, item.name);
      const stat = fs.statSync(fullPath);
      if (stat.size > 10 * 1024 * 1024) continue;

      const relPath = path
        .relative(rootDir, fullPath)
        .split(path.sep)
        .join("/");
      const ext = path.extname(item.name).toLowerCase();
      const isBinary = BINARY_EXTENSIONS.has(ext);
      const buffer = fs.readFileSync(fullPath);

      entries.push({
        path: relPath,
        category: classifyFile(relPath, isBinary),
        sizeBytes: buffer.length,
        isBinary,
        buffer,
        content: isBinary ? undefined : buffer.toString("utf8"),
      });
    }
  };

  walk(rootDir);

  entries.sort((a, b) => {
    const catDiff =
      categorySortOrder(a.category) - categorySortOrder(b.category);
    if (catDiff !== 0) return catDiff;
    return a.path.localeCompare(b.path);
  });

  return entries;
}

export function buildProjectZip(rootDir: string): {
  zipBuffer: Buffer;
  files: PackagedFileEntry[];
  totalUncompressedBytes: number;
} {
  const files = collectProjectFiles(rootDir);
  const now = new Date();
  const { dosTime, dosDate } = getDosDateTime(now);

  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let localOffset = 0;
  let totalUncompressedBytes = 0;

  for (const file of files) {
    totalUncompressedBytes += file.sizeBytes;
    const nameBuf = Buffer.from(file.path, "utf8");
    const checksum = crc32(file.buffer);
    const deflated = file.isBinary
      ? file.buffer
      : zlib.deflateRawSync(file.buffer, { level: 6 });

    const useDeflate = !file.isBinary && deflated.length < file.buffer.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : file.buffer;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8); // compression method
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(file.buffer.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localChunks.push(localHeader, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(file.buffer.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attrs
    centralHeader.writeUInt32LE(0, 38); // external file attrs
    centralHeader.writeUInt32LE(localOffset, 42);

    centralChunks.push(centralHeader, nameBuf);

    localOffset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuffer = Buffer.concat(centralChunks);

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  const zipBuffer = Buffer.concat([...localChunks, centralDirBuffer, eocd]);

  return {
    zipBuffer,
    files,
    totalUncompressedBytes,
  };
}

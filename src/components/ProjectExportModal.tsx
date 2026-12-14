import { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileArchive,
  FileCode2,
  Loader2,
  X,
} from "lucide-react";

interface ExportedProjectFile {
  path: string;
  category: "source" | "config" | "manifest" | "asset";
  sizeBytes: number;
  isBinary: boolean;
  content?: string;
}

interface ProjectExportResponse {
  projectName: string;
  fileCount: number;
  totalBytes: number;
  files: ExportedProjectFile[];
}

interface ProjectExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type CategoryFilter = "all" | "source" | "config_manifest" | "asset";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function ProjectExportModal({
  isOpen,
  onClose,
}: ProjectExportModalProps) {
  const [data, setData] = useState<ProjectExportResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<CategoryFilter>("all");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [zipStatusText, setZipStatusText] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadFiles = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/project-export/files");
        if (!res.ok) {
          throw new Error("Could not load project file list.");
        }
        const json = (await res.json()) as ProjectExportResponse;
        if (!cancelled) {
          setData(json);
          const firstText = json.files.find((f) => !f.isBinary);
          setSelectedPath((prev) => prev || firstText?.path || null);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to inspect project files."
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void loadFiles();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const filteredFiles = useMemo(() => {
    if (!data) return [];
    return data.files.filter((f) => {
      if (filter === "source") return f.category === "source";
      if (filter === "config_manifest") {
        return f.category === "config" || f.category === "manifest";
      }
      if (filter === "asset") return f.category === "asset";
      return true;
    });
  }, [data, filter]);

  const activeFile = useMemo(() => {
    if (!data) return null;
    return (
      data.files.find((f) => f.path === selectedPath) ||
      filteredFiles[0] ||
      null
    );
  }, [data, filteredFiles, selectedPath]);

  if (!isOpen) return null;

  const handleDownloadZip = async () => {
    setIsDownloadingZip(true);
    setZipStatusText(null);
    setError(null);
    try {
      const res = await fetch("/api/project-export.zip");
      if (!res.ok) {
        throw new Error("ZIP package generation failed.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "dls-ai-assistant-project.zip";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setZipStatusText(
        `Downloaded dls-ai-assistant-project.zip (${formatBytes(blob.size)})`
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? `${err.message} You can still copy any file individually below.`
          : "ZIP download was blocked. Copy the individual files below."
      );
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const handleCopySingleFile = async (file: ExportedProjectFile) => {
    if (!file.content) return;
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedPath(file.path);
      window.setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopyAllTextFiles = async () => {
    if (!data) return;
    const bundle = data.files
      .filter((f) => !f.isBinary && typeof f.content === "string")
      .map(
        (f) =>
          `==================== FILE: ${f.path} (${f.category}) ====================\n${f.content}`
      )
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(bundle);
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Package and export project source ZIP"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileArchive className="w-5 h-5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                Export Project Source, Config & Manifests
              </h2>
              <p className="text-xs text-slate-500 tabular-nums">
                {data
                  ? `${data.fileCount} files packaged · ${formatBytes(data.totalBytes)} uncompressed`
                  : "Scanning project files..."}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close project export dialog"
            className="min-h-[36px] min-w-[36px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* ZIP Download Banner + Individual Copy Guidance */}
        <div className="px-4 sm:px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 max-w-xl">
            <p className="text-xs sm:text-sm font-medium text-slate-800">
              Download everything in a single ZIP archive (source code, configuration, and manifest files).
            </p>
            <p className="text-xs text-slate-600 font-bengali">
              যদি ব্রাউজার বা প্রিভিউ ফ্রেম থেকে ZIP ডাউনলোড কাজ না করে, নিচের তালিকা থেকে প্রতিটি ফাইল আলাদাভাবে কপি করে নিতে পারবেন।
            </p>
            {zipStatusText && (
              <p className="text-xs font-medium text-emerald-700 tabular-nums">
                {zipStatusText}
              </p>
            )}
            {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isDownloadingZip || isLoading}
              onClick={() => void handleDownloadZip()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              {isDownloadingZip ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>Download Project ZIP</span>
            </button>

            <a
              href="/api/project-export.zip"
              download="dls-ai-assistant-project.zip"
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              Direct Link
            </a>

            <button
              type="button"
              disabled={!data}
              onClick={() => void handleCopyAllTextFiles()}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {copiedAll ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Copied All Code</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy All Text Files</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Category Filter Bar */}
        <div className="px-4 sm:px-6 py-2.5 border-b border-slate-100 flex flex-wrap items-center gap-1.5 bg-white">
          {(
            [
              { id: "all", label: "All Files" },
              { id: "source", label: "Source Code" },
              { id: "config_manifest", label: "Config & Manifest" },
              { id: "asset", label: "Assets" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                filter === tab.id
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200/70"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Main Split Body: File List + Code Preview & Individual Copy */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
          {/* File List */}
          <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-slate-200 overflow-y-auto max-h-56 md:max-h-none divide-y divide-slate-100">
            {isLoading ? (
              <div className="p-6 flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                <span>Reading workspace files...</span>
              </div>
            ) : (
              filteredFiles.map((file) => {
                const isSelected = activeFile?.path === file.path;
                const isCopied = copiedPath === file.path;
                return (
                  <div
                    key={file.path}
                    className={`flex items-center justify-between gap-2 px-4 py-2.5 text-xs transition-colors ${
                      isSelected ? "bg-emerald-50/80" : "hover:bg-slate-50"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedPath(file.path)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="font-mono font-medium text-slate-900 truncate">
                        {file.path}
                      </div>
                      <div className="text-[11px] text-slate-500 capitalize tabular-nums">
                        {file.category} · {formatBytes(file.sizeBytes)}
                      </div>
                    </button>

                    {!file.isBinary && file.content !== undefined && (
                      <button
                        type="button"
                        onClick={() => void handleCopySingleFile(file)}
                        className="min-h-[30px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-700" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Selected File Code Viewer */}
          <div className="md:col-span-7 flex flex-col min-h-0 bg-slate-950 text-slate-100">
            {activeFile ? (
              <>
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="font-mono text-xs text-slate-200 truncate">
                      {activeFile.path}
                    </span>
                  </div>
                  {!activeFile.isBinary && activeFile.content !== undefined && (
                    <button
                      type="button"
                      onClick={() => void handleCopySingleFile(activeFile)}
                      className="min-h-[30px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedPath === activeFile.path ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Copied File</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy File</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="flex-1 overflow-auto p-4 font-mono text-[11px] leading-relaxed">
                  {activeFile.isBinary ? (
                    <p className="text-slate-400">
                      Binary asset ({formatBytes(activeFile.sizeBytes)}). Included inside the downloadable ZIP archive.
                    </p>
                  ) : (
                    <pre className="whitespace-pre-wrap break-words text-slate-200">
                      {activeFile.content}
                    </pre>
                  )}
                </div>
              </>
            ) : (
              <div className="p-6 text-xs text-slate-400">
                Select a file from the list to inspect or copy its contents.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

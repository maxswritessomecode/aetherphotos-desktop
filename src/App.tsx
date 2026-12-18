import { useState, useEffect, useRef } from "react";
import "./App.css";
import { open } from "@tauri-apps/plugin-dialog";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

type Step = "setup" | "dashboard" | "scan" | "report" | "execute";

const API_BASE = "http://localhost:14214";

function App() {
  // Navigation & Step control
  const [activeStep, setActiveStep] = useState<Step>("setup");

  // Configuration state
  const [destDir, setDestDir] = useState("/Volumes/T9_2T/Centralized Photos");

  // New source state
  const [newSourceDir, setNewSourceDir] = useState("");

  // Dynamic backend health tracking
  const [backendStatus, setBackendStatus] = useState<"checking" | "connected" | "offline">("checking");

  // Track run ID for cancellation
  const [currentRunId, setCurrentRunId] = useState<number | null>(null);

  // Refs for tracking active intervals and scanning state across closures
  const simIntervalRef = useRef<any>(null);
  const isScanningRef = useRef(false);

  // Native browsing helper for files, directories, or package bundles
  const secureFetch = async (url: string, options?: RequestInit) => {
    try {
      return await tauriFetch(url, options as any);
    } catch (e) {
      console.log("Native Tauri HTTP plugin not available, falling back to browser fetch.");
      return await fetch(url, options);
    }
  };

  // Run health check on mount
  useEffect(() => {
    const checkBackend = async () => {
      try {
        const response = await secureFetch(`${API_BASE}/`);
        if (response.ok) {
          const data = await response.json();
          if (data.status === "ok") {
            setBackendStatus("connected");
            return;
          }
        }
        setBackendStatus("offline");
      } catch (e) {
        setBackendStatus("offline");
      }
    };
    checkBackend();
    const interval = setInterval(checkBackend, 5000);
    return () => clearInterval(interval);
  }, []);

  const browseLocation = async (
    title: string,
    defaultPath: string,
    isFolder: boolean,
    extensions?: string[]
  ): Promise<string | null> => {
    try {
      const selected = await open({
        directory: isFolder,
        multiple: false,
        title: title,
        defaultPath: defaultPath,
        filters: extensions ? [{ name: title, extensions }] : undefined
      });
      if (selected) {
        return Array.isArray(selected) ? selected[0] : selected;
      }
    } catch (e) {
      console.log("Native dialog plugin not initialized. Running mock picker...");
      const fallback = prompt(`Enter path for: ${title}`, defaultPath);
      return fallback;
    }
    return null;
  };

  const handleDestBrowse = async () => {
    const selected = await browseLocation("Select Centralized Photo Library", destDir, true);
    if (selected) setDestDir(selected);
  };

  const handleNewSourceBrowseFolder = async () => {
    const selected = await browseLocation("Select New Photo Folder", "", true);
    if (selected) setNewSourceDir(selected);
  };

  const handleNewSourceBrowseFile = async () => {
    // macOS Photos Library is a package, which acts like a file in pickers
    const selected = await browseLocation("Select Zip or Photos Library", "", false, ['zip', 'photoslibrary']);
    if (selected) setNewSourceDir(selected);
  };

  const configureLibrary = () => {
    if (!destDir) return;
    setActiveStep("dashboard");
  };

  // Real-time scan indicators for incremental source
  const [scannedCount, setScannedCount] = useState(0);
  const [scanProgress, setScanProgress] = useState(0);

  // Report statistics (Incremental)
  const [totalLibraryAssets, setTotalLibraryAssets] = useState(119472); // Mock baseline
  const [totalLibrarySize, setTotalLibrarySize] = useState(389472000000); // ~389 GB baseline

  const [newUniqueCount, setNewUniqueCount] = useState(0);
  const [newDuplicateCount, setNewDuplicateCount] = useState(0);
  const [newReclaimableBytes, setNewReclaimableBytes] = useState(0);

  // Execution state
  const [copiedCount, setCopiedCount] = useState(0);
  const [execProgress, setExecProgress] = useState(0);
  const [execStatus, setExecStatus] = useState("Simulating copies...");

  const startScan = async () => {
    if (!newSourceDir) {
      alert("Please select a source to import.");
      return;
    }
    
    setActiveStep("scan");
    setScanProgress(0);
    setScannedCount(0);
    isScanningRef.current = true;

    try {
      const response = await secureFetch(`${API_BASE}/scan_incremental`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_dir: newSourceDir,
          dest_dir: destDir
        })
      });
      
      if (!response.ok) {
        throw new Error("Failed to start scan");
      }
      
      const data = await response.json();
      const runId = data.run_id;
      setCurrentRunId(runId);
      
      // Poll for completion
      const scanInterval = setInterval(async () => {
        if (!isScanningRef.current) {
          clearInterval(scanInterval);
          return;
        }
        
        try {
          const statusRes = await secureFetch(`${API_BASE}/run/${runId}?db_path=${encodeURIComponent(`${destDir}/registry.db`)}`);
          if (statusRes.ok) {
            const statusData = await statusRes.json();
            
            if (statusData.scanned_count !== undefined) {
              setScannedCount(statusData.scanned_count);
            }

            // Artificial progress animation for UX since backend doesn't expose total scan progress yet
            setScanProgress(prev => (prev < 90 ? prev + (90 - prev) * 0.1 : 90));
            
            if (statusData.run_status === 'completed' || statusData.run_status === 'failed') {
              clearInterval(scanInterval);
              if (!isScanningRef.current) return;
              
              // Run dedup after scan
              await secureFetch(`${API_BASE}/dedup`, { 
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ db_path: `${destDir}/registry.db` })
              });
              
              // Fetch report stats
              const reportRes = await secureFetch(`${API_BASE}/report?db_path=${encodeURIComponent(`${destDir}/registry.db`)}`);
              if (reportRes.ok) {
                const report = await reportRes.json();
                
                // For incremental, the "duplicates" are either duplicates within the source, 
                // or duplicates against the central library.
                setNewUniqueCount(report.unique_canonical);
                setNewDuplicateCount(report.duplicates);
                setNewReclaimableBytes(report.reclaimable_bytes);
              }
              
              setActiveStep("report");
              isScanningRef.current = false;
            }
          }
        } catch (e) {
          console.error("Error polling scan status:", e);
        }
      }, 1000);
      
      simIntervalRef.current = scanInterval;
    } catch (e) {
      console.error("Backend error:", e);
      alert("Failed to connect to backend sidecar. Ensure it is running.");
      setActiveStep("dashboard");
      isScanningRef.current = false;
    }
  };

  const cancelScan = async () => {
    isScanningRef.current = false;
    
    if (simIntervalRef.current) {
      clearInterval(simIntervalRef.current);
      simIntervalRef.current = null;
    }

    if (currentRunId !== null) {
      try {
        await secureFetch(`${API_BASE}/scan/cancel/${currentRunId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ db_path: `${destDir}/registry.db` })
        });
      } catch (e) {
        console.error("Error cancelling scan:", e);
      }
      setCurrentRunId(null);
    }
    
    setActiveStep("dashboard");
  };

  const startExecute = async (noDryRun: boolean) => {
    setActiveStep("execute");
    setCopiedCount(0);
    setExecProgress(0);
    setExecStatus(noDryRun ? "Importing new photos..." : "Simulating dry-run import...");

    try {
      await secureFetch(`${API_BASE}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dest: destDir,
          no_dry_run: noDryRun,
          db_path: `${destDir}/registry.db`
        })
      });

      const interval = setInterval(async () => {
        try {
          const res = await secureFetch(`${API_BASE}/execute/status`);
          if (res.ok) {
            const data = await res.json();
            setCopiedCount(data.copied_count);
            
            if (data.total_to_copy > 0) {
              setExecProgress((data.copied_count / data.total_to_copy) * 100);
            }
            
            if (data.status === "completed" || data.status === "failed") {
              clearInterval(interval);
              setExecStatus(noDryRun ? "Import complete!" : `Dry-run simulation complete! ${data.errors} errors.`);
              
              if (noDryRun) {
                // In a real app we'd fetch the total library stats from the DB here
                setTotalLibraryAssets(prev => prev + data.copied_count);
                // We don't have accurate size of the copied files in the status, so leave it or mock it
                setTotalLibrarySize(prev => prev + (data.copied_count * 4500000));
              }
            }
          }
        } catch (e) {
          console.error("Status polling failed", e);
        }
      }, 500);

    } catch (e) {
      console.error("Execution failed", e);
      setExecStatus("Import failed.");
    }
  };

  const finishExecute = () => {
    setNewSourceDir("");
    setActiveStep("dashboard");
  };

  const formatBytes = (bytesNum: number) => {
    if (!bytesNum) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.floor(Math.log(bytesNum) / Math.log(k));
    return parseFloat((bytesNum / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  return (
    <div className="app-container">
      <header>
        <div className="logo-section">
          <div className="logo-icon">▲</div>
          <div className="logo-text">AetherPhotos</div>
        </div>
        <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          {backendStatus === "connected" ? (
            <span className="badge badge-canonical" style={{ background: "rgba(16, 185, 129, 0.15)", border: "1px solid rgba(16, 185, 129, 0.3)", color: "#34d399", padding: "4px 8px", borderRadius: "6px", fontSize: "0.8rem", fontWeight: "600" }}>
              ● Backend Connected
            </span>
          ) : (
            <span className="badge badge-duplicate" style={{ background: "rgba(245, 158, 11, 0.15)", border: "1px solid rgba(245, 158, 11, 0.3)", color: "#fbbf24", padding: "4px 8px", borderRadius: "6px", fontSize: "0.8rem", fontWeight: "600" }}>
              ▲ Standalone Demo Mode
            </span>
          )}
          <div className="badge-private">✔ 100% Local & Private</div>
        </div>
      </header>

      {activeStep === "setup" && (
        <div className="card setup-card">
          <div className="setup-hero">
            <div className="setup-icon">🗄️</div>
            <h2>Configure Central Library</h2>
            <p style={{ color: "#94a3b8", marginBottom: "32px", maxWidth: "400px", margin: "0 auto 32px auto" }}>
              AetherPhotos stores a persistent database of your photos. Select your master destination folder. Future imports will be deduplicated against this library.
            </p>
          </div>

          <div className="source-item" style={{ border: "1px solid var(--accent-cyan)", background: "rgba(6, 182, 212, 0.05)" }}>
            <div className="source-header">
              <div className="source-title" style={{ color: "var(--accent-cyan)", fontWeight: "600" }}>🎯 Centralized Photo Storage</div>
            </div>
            <div className="source-input-row">
              <input
                className="source-input"
                value={destDir}
                onChange={(e) => setDestDir(e.target.value)}
                placeholder="/path/to/central/library"
              />
              <button className="btn btn-secondary" style={{ padding: "8px 12px", whiteSpace: "nowrap" }} onClick={handleDestBrowse}>
                📂 Browse
              </button>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "24px" }}>
            <button className="btn btn-accent" onClick={configureLibrary} disabled={!destDir}>
              Initialize Library ➔
            </button>
          </div>
        </div>
      )}

      {activeStep === "dashboard" && (
        <div className="dashboard-container">
          <div className="card library-stats-card">
            <div className="library-header">
              <h3>Your Central Library</h3>
              <div className="library-path" title={destDir}>{destDir}</div>
            </div>
            
            <div className="stats-grid">
              <div className="stat-box">
                <div className="stat-val" style={{ color: "var(--accent-green)" }}>{totalLibraryAssets.toLocaleString()}</div>
                <div className="stat-lbl">Total Unique Photos</div>
              </div>
              <div className="stat-box">
                <div className="stat-val">{formatBytes(totalLibrarySize)}</div>
                <div className="stat-lbl">Storage Used</div>
              </div>
              <div className="stat-box">
                <div className="stat-val">Synced</div>
                <div className="stat-lbl">Database Status</div>
              </div>
            </div>
          </div>

          <div className="card import-card" style={{ marginTop: "24px" }}>
            <h2>Import New Source</h2>
            <p style={{ color: "#94a3b8", marginBottom: "20px" }}>
              Add a new folder or Google Takeout zip. AetherPhotos will compare it against your Central Library and only import new, unique photos.
            </p>

            <div className="source-item">
              <div className="source-header">
                <div className="source-title">📁 New Photo Source</div>
                <span className="badge badge-canonical">Folder or Zip</span>
              </div>
              <div className="source-input-row">
                <input
                  className="source-input"
                  value={newSourceDir}
                  onChange={(e) => setNewSourceDir(e.target.value)}
                  placeholder="Select a folder, zip, or Photos Library..."
                />
                <button className="btn btn-secondary" style={{ padding: "8px 12px", whiteSpace: "nowrap", marginLeft: "8px" }} onClick={handleNewSourceBrowseFolder}>
                  📂 Browse Folder
                </button>
                <button className="btn btn-secondary" style={{ padding: "8px 12px", whiteSpace: "nowrap", marginLeft: "8px" }} onClick={handleNewSourceBrowseFile}>
                  📦 Browse File
                </button>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "24px" }}>
              <button className="btn btn-accent" onClick={startScan} disabled={!newSourceDir}>
                ⚡ Scan & Compare
              </button>
            </div>
          </div>
        </div>
      )}

      {activeStep === "scan" && (
        <div className="card">
          <div className="radar-container">
            <div className="sonar-radar">
              <div className="radar-dot"></div>
            </div>
            <h2>Scanning New Source...</h2>
            <p style={{ color: "#94a3b8", marginTop: "4px" }}>
              Comparing {newSourceDir} against your Central Library database.
            </p>
          </div>

          <div className="progress-bar-container">
            <div className="progress-bar-fill" style={{ width: `${scanProgress}%` }}></div>
          </div>

          <div style={{ textAlign: "center", fontSize: "1.25rem", fontWeight: "700", marginTop: "16px" }}>
            {scannedCount.toLocaleString()} files scanned
          </div>

          <div style={{ marginTop: "32px", display: "flex", justifyContent: "center" }}>
            <button className="btn btn-secondary" onClick={cancelScan} style={{ minWidth: "150px" }}>
              ✕ Cancel Scan
            </button>
          </div>
        </div>
      )}

      {activeStep === "report" && (
        <div className="card">
          <h2>Import Analysis Complete</h2>
          <p style={{ color: "#94a3b8", marginBottom: "20px" }}>
            We compared the new source against your Central Library. Here's what we found.
          </p>

          <div className="report-layout">
            <div>
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>File Count</th>
                      <th>Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>
                        <span className="badge badge-canonical">New</span>
                      </td>
                      <td style={{ fontWeight: "700", color: "var(--accent-green)" }}>{newUniqueCount.toLocaleString()}</td>
                      <td>New unique photos ready to import.</td>
                    </tr>
                    <tr>
                      <td>
                        <span className="badge badge-duplicate">Duplicate</span>
                      </td>
                      <td style={{ fontWeight: "700", color: "var(--accent-yellow)" }}>{newDuplicateCount.toLocaleString()}</td>
                      <td>Photos already in your Central Library.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="dashboard-hero">
              <h3>Duplicates Prevented</h3>
              <div className="saving-text">{formatBytes(newReclaimableBytes)}</div>
              <p style={{ color: "#94a3b8", fontSize: "0.85rem", margin: "8px 0 24px 0" }}>
                You don't need to keep the original source folder once the import is complete.
              </p>
              <div style={{ display: "flex", gap: "10px", width: "100%" }}>
                <button className="btn btn-secondary" style={{ flex: 1, justifyContent: "center" }} onClick={() => startExecute(false)}>
                  🔍 Dry-Run
                </button>
                <button className="btn btn-accent" style={{ flex: 2, justifyContent: "center" }} onClick={() => startExecute(true)}>
                  🚀 Import {newUniqueCount} Photos
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeStep === "execute" && (
        <div className="card">
          <div style={{ padding: "40px 0", textAlign: "center" }}>
            <h2>{execStatus}</h2>
            <p style={{ color: "#94a3b8", marginTop: "8px" }}>
              Copying new photos to your Central Library and updating the database.
            </p>
          </div>

          <div className="progress-bar-container">
            <div className="progress-bar-fill" style={{ width: `${execProgress}%` }}></div>
          </div>

          <div style={{ textAlign: "center", fontSize: "1.25rem", fontWeight: "700", marginTop: "16px" }}>
            {copiedCount.toLocaleString()} / {newUniqueCount.toLocaleString()} files imported
          </div>

          {execProgress >= 100 && (
            <button
              className="btn btn-accent"
              style={{ alignSelf: "center", marginTop: "32px" }}
              onClick={finishExecute}
            >
              ✔ Return to Dashboard
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default App;

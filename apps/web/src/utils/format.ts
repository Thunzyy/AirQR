/**
 * Formatting utility functions
 */

/**
 * Format bytes to human-readable size
 * @param bytes - Number of bytes
 * @returns Formatted string (e.g., "1.5 MB")
 */
export function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';

  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

/**
 * Format duration in seconds to human-readable time
 * @param seconds - Duration in seconds
 * @returns Formatted string (e.g., "1m 30s")
 */
export function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  if (minutes < 60) {
    return remainingSeconds > 0
      ? `${minutes}m ${remainingSeconds.toFixed(0)}s`
      : `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  return remainingMinutes > 0
    ? `${hours}h ${remainingMinutes}m`
    : `${hours}h`;
}

/**
 * Format date to relative time string
 * @param date - Date object or ISO string
 * @returns Category string ('today', 'yesterday', or 'older')
 */
export function formatDateCategory(date: Date | string): 'today' | 'yesterday' | 'older' {
  const inputDate = date instanceof Date ? date : new Date(date);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const isToday = inputDate.toDateString() === today.toDateString();
  const isYesterday = inputDate.toDateString() === yesterday.toDateString();

  if (isToday) return 'today';
  if (isYesterday) return 'yesterday';
  return 'older';
}

/**
 * Format scan session ID for display
 * Extracts timestamp from session IDs like "scan_1768934204423"
 * @param sessionId - Session ID to format
 * @returns Formatted display name (e.g., "Scan 1768934204423")
 */
export function formatScanDisplayName(sessionId: string): string {
  // Handle format: "scan_TIMESTAMP" (e.g., "scan_1768934204423")
  if (sessionId.startsWith('scan_') && sessionId.length > 5) {
    const timestampPart = sessionId.substring(5);
    // Take first 13 chars of timestamp for readability
    const displayPart = timestampPart.length > 13
      ? timestampPart.substring(0, 13)
      : timestampPart;
    return `Scan ${displayPart}`;
  }
  // For other formats, just show as-is with "Scan" prefix
  return `Scan ${sessionId}`;
}

export function normalizeScanFilename(filename?: string): string | null {
  if (!filename) return null;
  const trimmed = filename.trim();
  if (!trimmed) return null;
  if (trimmed === 'Unknown File' || trimmed === 'Scanning...') {
    return null;
  }
  if (trimmed.startsWith('DBG:')) {
    return null;
  }
  return trimmed;
}

export function resolveIncompleteScanName(
  filename: string | undefined,
  sessionId: string | undefined
): string {
  const normalized = normalizeScanFilename(filename);
  if (normalized) return normalized;
  if (sessionId) return formatScanDisplayName(sessionId);
  return 'Scanning...';
}

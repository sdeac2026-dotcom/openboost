// AutoFit: per-platform video specs, client-side file analysis, compliance
// reports and ffmpeg reformatting jobs. Mirrors core/src/optimizer.rs.

export interface VideoFacts {
  width: number;
  height: number;
  durationSec: number;
  sizeBytes: number;
}

export interface SafeZones { top: number; bottom: number; left: number; right: number; }

export interface PlatformSpec {
  id: string;
  label: string;
  aspect: [number, number];
  minWidth: number;
  minHeight: number;
  maxDurationSec: number;
  recDurationSec: number;
  recBitrateMbps: number;
  safe: SafeZones;
  hookSec: number;
  notes: string[];
}

export const SPECS: PlatformSpec[] = [
  {
    id: 'tiktok', label: 'TikTok', aspect: [9, 16], minWidth: 720, minHeight: 1280,
    maxDurationSec: 600, recDurationSec: 34, recBitrateMbps: 8,
    safe: { top: 0.05, bottom: 0.12, left: 0.08, right: 0.08 }, hookSec: 3,
    notes: ['Keep text out of the right rail and the bottom third (captions/CTA).', 'A strong hook in the first 3s beats a perfect loop.'],
  },
  {
    id: 'youtube_shorts', label: 'YouTube Shorts', aspect: [9, 16], minWidth: 720, minHeight: 1280,
    maxDurationSec: 180, recDurationSec: 45, recBitrateMbps: 10,
    safe: { top: 0.06, bottom: 0.14, left: 0.06, right: 0.06 }, hookSec: 3,
    notes: ['Sub-60s retains better swipe-through rates for most niches.'],
  },
  {
    id: 'youtube', label: 'YouTube (long-form)', aspect: [16, 9], minWidth: 1280, minHeight: 720,
    maxDurationSec: 43200, recDurationSec: 480, recBitrateMbps: 12,
    safe: { top: 0.04, bottom: 0.08, left: 0.04, right: 0.04 }, hookSec: 15,
    notes: ['Ranking = thumbnail CTR x average view duration. Plan chapters.'],
  },
  {
    id: 'meta_reels', label: 'FB / IG Reels', aspect: [9, 16], minWidth: 720, minHeight: 1280,
    maxDurationSec: 90, recDurationSec: 30, recBitrateMbps: 8,
    safe: { top: 0.08, bottom: 0.16, left: 0.08, right: 0.12 }, hookSec: 3,
    notes: ['Over 90s is demoted out of the Reels surface.', 'Shares and comments outweigh likes — end with a real question.'],
  },
  {
    id: 'meta_feed', label: 'Facebook Feed', aspect: [4, 5], minWidth: 864, minHeight: 1080,
    maxDurationSec: 240, recDurationSec: 60, recBitrateMbps: 8,
    safe: { top: 0.04, bottom: 0.1, left: 0.04, right: 0.04 }, hookSec: 5,
    notes: ['4:5 vertical takes the most feed real estate on mobile.'],
  },
];

export interface Issue { level: 'error' | 'warn' | 'info'; message: string; }
export interface ComplianceReport {
  platform: string;
  score: number;
  compliant: boolean;
  issues: Issue[];
}

/** Read width/height/duration from a video file using a scratch <video> element. */
export function analyzeFile(file: File): Promise<VideoFacts> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const cleanup = () => URL.revokeObjectURL(url);
    video.onloadedmetadata = () => {
      const facts: VideoFacts = {
        width: video.videoWidth,
        height: video.videoHeight,
        durationSec: isFinite(video.duration) ? video.duration : 0,
        sizeBytes: file.size,
      };
      cleanup();
      resolve(facts);
    };
    video.onerror = () => { cleanup(); reject(new Error('Could not read video metadata — is this a video file?')); };
    video.src = url;
  });
}

export function compliance(spec: PlatformSpec, f: VideoFacts): ComplianceReport {
  const issues: Issue[] = [];
  let score = 100;

  const want = spec.aspect[0] / spec.aspect[1];
  const have = f.width / f.height;
  if (Math.abs(have - want) / want > 0.03) {
    issues.push({ level: 'error', message: `Aspect ratio ${have.toFixed(3)} does not match ${spec.aspect[0]}:${spec.aspect[1]} — reframe before publishing.` });
    score -= 35;
  }
  if (f.width < spec.minWidth || f.height < spec.minHeight) {
    issues.push({ level: 'error', message: `Resolution ${f.width}x${f.height} is below the ${spec.minWidth}x${spec.minHeight} minimum.` });
    score -= 25;
  }
  if (f.durationSec > spec.maxDurationSec) {
    issues.push({ level: 'error', message: `Duration ${f.durationSec.toFixed(0)}s exceeds the ${spec.maxDurationSec}s max for ${spec.label}.` });
    score -= 40;
  } else if (f.durationSec > spec.recDurationSec) {
    issues.push({ level: 'warn', message: `Duration ${f.durationSec.toFixed(0)}s is above the ${spec.recDurationSec}s sweet spot for ${spec.label}.` });
    score -= 10;
  } else if (f.durationSec < 5) {
    issues.push({ level: 'warn', message: 'Under 5s — too short for meaningful watch signals.' });
    score -= 10;
  }
  if (f.durationSec > 0) {
    const mbps = (f.sizeBytes * 8) / f.durationSec / 1e6;
    if (mbps < spec.recBitrateMbps * 0.5) {
      issues.push({ level: 'warn', message: `Estimated bitrate ${mbps.toFixed(1)} Mbps is soft for ${spec.label} (target ~${spec.recBitrateMbps} Mbps).` });
      score -= 10;
    } else if (mbps > spec.recBitrateMbps * 2.5) {
      issues.push({ level: 'info', message: `Bitrate ${mbps.toFixed(1)} Mbps is generous — re-export at ~${spec.recBitrateMbps} Mbps to shrink the upload.` });
    }
  }
  issues.push({ level: 'info', message: `Hook: the first ${spec.hookSec}s decide most of the ranking signal — front-load the payoff.` });
  if (spec.notes[0]) issues.push({ level: 'info', message: spec.notes[0] });

  return {
    platform: spec.label,
    score: Math.max(0, Math.min(100, Math.round(score))),
    compliant: !issues.some((i) => i.level === 'error'),
    issues,
  };
}

/** The ffmpeg job that re-formats any file into a platform spec. */
export function transcodeJob(spec: PlatformSpec): string[] {
  const [aw, ah] = spec.aspect;
  // target pixel size with the long side at 1920 (or 1080 tall * ratio)
  const targetH = ah >= aw ? 1920 : 1080;
  const targetW = Math.round((aw / ah) * targetH);
  return [
    'ffmpeg', '-i', 'master.mp4',
    '-vf', `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2`,
    '-c:v', 'libx264', '-b:v', `${spec.recBitrateMbps}M`, '-r', '30',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    `${spec.id}.mp4`,
  ];
}
